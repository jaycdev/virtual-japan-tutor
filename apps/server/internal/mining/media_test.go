package mining_test

import (
	"bytes"
	"encoding/binary"
	"errors"
	"testing"

	"github.com/jaycdev/virtual-japan-tutor/apps/server/internal/mining"
)

// --- hand-built media ---

// webpLossy is the start of a lossy WebP (VP8) picture of the given size: the RIFF header,
// the VP8 chunk's frame tag and start code, and the 14-bit width and height.
func webpLossy(width, height int) []byte {
	chunk := []byte{0x10, 0x02, 0x00, 0x9d, 0x01, 0x2a} // frame tag (key frame), start code
	chunk = binary.LittleEndian.AppendUint16(chunk, uint16(width))
	chunk = binary.LittleEndian.AppendUint16(chunk, uint16(height))
	return riffWebP("VP8 ", chunk)
}

// webpLossless is a VP8L picture: its signature byte, then width-1 and height-1 as 14 bits.
func webpLossless(width, height int) []byte {
	bits := uint32(width-1) | uint32(height-1)<<14
	chunk := binary.LittleEndian.AppendUint32([]byte{0x2f}, bits)
	return riffWebP("VP8L", chunk)
}

// webpExtended is a VP8X picture: flags, then the canvas width-1 and height-1 as 24 bits.
func webpExtended(width, height int) []byte {
	chunk := []byte{0, 0, 0, 0}
	chunk = append(chunk, byte(width-1), byte((width-1)>>8), byte((width-1)>>16))
	chunk = append(chunk, byte(height-1), byte((height-1)>>8), byte((height-1)>>16))
	return riffWebP("VP8X", chunk)
}

func riffWebP(fourCC string, chunk []byte) []byte {
	body := append([]byte("WEBP"+fourCC), binary.LittleEndian.AppendUint32(nil, uint32(len(chunk)))...)
	body = append(body, chunk...)
	return append(append([]byte("RIFF"), binary.LittleEndian.AppendUint32(nil, uint32(len(body)))...), body...)
}

// oggPage is one Ogg page carrying each packet as one lacing segment (every packet under
// 255 bytes), with no checksum: the server reads structure, not integrity.
func oggPage(granule int64, packets ...[]byte) []byte { return oggPageOfStream(1, granule, packets...) }

// oggPageOfStream is oggPage in the logical stream with the given serial number.
func oggPageOfStream(serial byte, granule int64, packets ...[]byte) []byte {
	page := []byte("OggS\x00\x00")
	page = binary.LittleEndian.AppendUint64(page, uint64(granule))
	page = append(page, serial, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) // serial, sequence, checksum
	page = append(page, byte(len(packets)))
	for _, p := range packets {
		page = append(page, byte(len(p)))
	}
	for _, p := range packets {
		page = append(page, p...)
	}
	return page
}

func opusHead(preSkip int) []byte {
	h := []byte("OpusHead\x01\x01")
	h = binary.LittleEndian.AppendUint16(h, uint16(preSkip))
	h = binary.LittleEndian.AppendUint32(h, 48000)
	return append(h, 0, 0, 0) // gain, mapping family
}

// opusClip is an Opus-in-Ogg stream of the given pre-skip whose last page ends at granule.
func opusClip(preSkip int, granule int64) []byte {
	out := oggPage(0, opusHead(preSkip))
	out = append(out, oggPage(0, []byte("OpusTags"))...)
	audio := bytes.Repeat([]byte{0xAB}, 200)
	out = append(out, oggPage(granule/2, audio)...)
	return append(out, oggPage(granule, audio)...)
}

// --- Snapshot ---

func TestSnapshotMustBeWebPAtMost1280PixelsWide(t *testing.T) {
	for _, tc := range []struct {
		name string
		data []byte
		want error
	}{
		{"lossy at 1280 wide", webpLossy(1280, 720), nil},
		{"lossless at 1280 wide", webpLossless(1280, 720), nil},
		{"extended at 1280 wide", webpExtended(1280, 720), nil},
		{"lossy one pixel too wide", webpLossy(1281, 720), mining.ErrSnapshotTooWide},
		{"lossless one pixel too wide", webpLossless(1281, 720), mining.ErrSnapshotTooWide},
		{"extended one pixel too wide", webpExtended(1281, 720), mining.ErrSnapshotTooWide},
		{"a png", pngBytes, mining.ErrSnapshotNotWebP},
		{"a jpeg", jpegBytes, mining.ErrSnapshotNotWebP},
		{"text", []byte("not a picture"), mining.ErrSnapshotNotWebP},
		{"nothing", nil, mining.ErrSnapshotNotWebP},
		{"a webp header with no picture in it", []byte("RIFF\x04\x00\x00\x00WEBP"), mining.ErrSnapshotNotWebP},
		{"a lossy chunk cut short", webpLossy(640, 360)[:24], mining.ErrSnapshotNotWebP},
		{"a lossy chunk without its start code", append(webpLossy(640, 360)[:23:23], make([]byte, 7)...), mining.ErrSnapshotNotWebP},
		{"an unknown chunk", riffWebP("ABCD", make([]byte, 10)), mining.ErrSnapshotNotWebP},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := mining.CheckSnapshot(tc.data); !errors.Is(err, tc.want) {
				t.Errorf("CheckSnapshot = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestSnapshotOverOneMegabyteIsRefusedWhateverItContains(t *testing.T) {
	valid := webpLossy(1280, 720)
	atCap := append(valid[:len(valid):len(valid)], make([]byte, mining.MaxSnapshotBytes-len(valid))...)
	if err := mining.CheckSnapshot(atCap); err != nil {
		t.Fatalf("a snapshot of exactly 1 MB = %v, want it accepted", err)
	}
	if err := mining.CheckSnapshot(append(atCap, 0)); !errors.Is(err, mining.ErrSnapshotTooLarge) {
		t.Fatalf("a snapshot one byte over 1 MB = %v, want ErrSnapshotTooLarge", err)
	}
	if err := mining.CheckSnapshot(make([]byte, mining.MaxSnapshotBytes+1)); !errors.Is(err, mining.ErrSnapshotTooLarge) {
		t.Fatalf("an oversized non-picture = %v, want ErrSnapshotTooLarge (size is checked first)", err)
	}
}

// --- Voice Clip ---

func TestVoiceClipMustBeOpusInOggAtMostFifteenSeconds(t *testing.T) {
	const preSkip = 312
	for _, tc := range []struct {
		name string
		data []byte
		want error
	}{
		{"a short clip", opusClip(preSkip, preSkip+48000*3), nil},
		{"exactly fifteen seconds", opusClip(preSkip, preSkip+48000*15), nil},
		{"one sample over fifteen seconds", opusClip(preSkip, preSkip+48000*15+1), mining.ErrVoiceClipTooLong},
		{"a minute", opusClip(preSkip, preSkip+48000*60), mining.ErrVoiceClipTooLong},
		{"text", []byte("not audio"), mining.ErrVoiceClipNotOpus},
		{"nothing", nil, mining.ErrVoiceClipNotOpus},
		{"an mp3", []byte("ID3\x04\x00\x00\x00\x00\x00\x00"), mining.ErrVoiceClipNotOpus},
		{"ogg that is not opus", oggPage(0, []byte("\x01vorbis....")), mining.ErrVoiceClipNotOpus},
		{"an opus head cut short", oggPage(0, []byte("OpusHead\x01\x01")), mining.ErrVoiceClipNotOpus},
		{"an ogg page cut short", opusClip(preSkip, preSkip+48000)[:60], mining.ErrVoiceClipNotOpus},
		{"bytes after the last page", append(opusClip(preSkip, preSkip+48000), 0, 0, 0, 0, 0), mining.ErrVoiceClipNotOpus},
		{"no page finishing a packet", oggPage(-1, opusHead(preSkip)), mining.ErrVoiceClipNotOpus},
		{"a granule position below -1", append(oggPage(0, opusHead(preSkip)), oggPage(-2, []byte("x"))...), mining.ErrVoiceClipNotOpus},
		{"a chained stream with a second OpusHead", append(opusClip(preSkip, preSkip+48000), oggPage(preSkip+48000, opusHead(0))...), mining.ErrVoiceClipNotOpus},
		{"a chained stream with another serial number", append(opusClip(preSkip, preSkip+48000), oggPageOfStream(2, preSkip+96000, []byte("x"))...), mining.ErrVoiceClipNotOpus},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if err := mining.CheckVoiceClip(tc.data); !errors.Is(err, tc.want) {
				t.Errorf("CheckVoiceClip = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestVoiceClipDurationIsTheLastGranulePositionMinusPreSkip(t *testing.T) {
	// 15 s of audio after a long pre-skip is still 15 s: the pre-skip is not played.
	const preSkip = 3840
	if err := mining.CheckVoiceClip(opusClip(preSkip, preSkip+48000*15)); err != nil {
		t.Fatalf("15 s after a 3840-sample pre-skip = %v, want it accepted", err)
	}
	// A granule position below the pre-skip is no audio at all, not an overflow.
	if err := mining.CheckVoiceClip(opusClip(preSkip, 100)); err != nil {
		t.Fatalf("a clip shorter than its pre-skip = %v, want it accepted", err)
	}
}

func TestVoiceClipOverThreeHundredKilobytesIsRefusedWhateverItContains(t *testing.T) {
	big := opusClip(0, 48000)
	for len(big) <= mining.MaxVoiceClipBytes {
		big = append(big[:len(big):len(big)], oggPage(48000, bytes.Repeat([]byte{1}, 200))...)
	}
	if err := mining.CheckVoiceClip(big); !errors.Is(err, mining.ErrVoiceClipTooLarge) {
		t.Fatalf("a clip over 300 KB = %v, want ErrVoiceClipTooLarge", err)
	}
	if err := mining.CheckVoiceClip(make([]byte, mining.MaxVoiceClipBytes+1)); !errors.Is(err, mining.ErrVoiceClipTooLarge) {
		t.Fatalf("an oversized non-audio = %v, want ErrVoiceClipTooLarge (size is checked first)", err)
	}
}
