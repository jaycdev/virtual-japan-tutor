package mining

import (
	"bytes"
	"encoding/binary"
	"errors"
)

// Limits of a Mined Sentence's media (ADR 0019). The Scanner downscales and encodes before
// uploading; the server only checks and refuses, and never re-encodes.
const (
	// MaxSnapshotBytes and MaxSnapshotWidth bound a Snapshot.
	MaxSnapshotBytes = 1 << 20
	MaxSnapshotWidth = 1280
	// MaxVoiceClipBytes and MaxVoiceClipSeconds bound a Voice Clip.
	MaxVoiceClipBytes   = 300 << 10
	MaxVoiceClipSeconds = 15
)

// opusSampleRate is the rate Opus granule positions count at, whatever rate the clip was
// recorded at (RFC 7845).
const opusSampleRate = 48000

// Media errors; match with errors.Is.
var (
	// ErrSnapshotNotWebP is a Snapshot that is not a WebP picture by its bytes.
	ErrSnapshotNotWebP = errors.New("mining: the Snapshot is not a WebP picture")
	// ErrSnapshotTooWide is a Snapshot over MaxSnapshotWidth pixels wide.
	ErrSnapshotTooWide = errors.New("mining: the Snapshot is wider than 1280 pixels")
	// ErrSnapshotTooLarge is a Snapshot over MaxSnapshotBytes.
	ErrSnapshotTooLarge = errors.New("mining: the Snapshot is larger than 1 MB")
	// ErrVoiceClipNotOpus is a Voice Clip that is not Opus in an Ogg stream by its bytes.
	ErrVoiceClipNotOpus = errors.New("mining: the Voice Clip is not Opus audio in an Ogg file")
	// ErrVoiceClipTooLong is a Voice Clip over MaxVoiceClipSeconds.
	ErrVoiceClipTooLong = errors.New("mining: the Voice Clip is longer than 15 seconds")
	// ErrVoiceClipTooLarge is a Voice Clip over MaxVoiceClipBytes.
	ErrVoiceClipTooLarge = errors.New("mining: the Voice Clip is larger than 300 KB")
)

// CheckSnapshot refuses a Snapshot that is over the size limit, is not WebP by its bytes,
// or is wider than MaxSnapshotWidth pixels. The size is checked first, so a huge upload is
// refused as too large whatever it holds. The width is read from the picture's own header
// (lossy VP8, lossless VP8L or extended VP8X); the picture is never decoded.
func CheckSnapshot(data []byte) error {
	if len(data) > MaxSnapshotBytes {
		return ErrSnapshotTooLarge
	}
	width, ok := webpWidth(data)
	if !ok {
		return ErrSnapshotNotWebP
	}
	if width > MaxSnapshotWidth {
		return ErrSnapshotTooWide
	}
	return nil
}

// webpWidth reads the pixel width from a WebP file's first chunk. ok is false when the
// bytes are not a WebP picture with a readable header.
func webpWidth(data []byte) (width int, ok bool) {
	// RIFF header (12 bytes), then the first chunk: fourcc, size, payload.
	if len(data) < 20 || !bytes.Equal(data[:4], []byte("RIFF")) || !bytes.Equal(data[8:12], []byte("WEBP")) {
		return 0, false
	}
	payload := data[20:]
	switch string(data[12:16]) {
	case "VP8 ":
		// 3-byte frame tag, the start code 9d 01 2a, then 14-bit width and height.
		if len(payload) < 10 || !bytes.Equal(payload[3:6], []byte{0x9d, 0x01, 0x2a}) {
			return 0, false
		}
		return int(binary.LittleEndian.Uint16(payload[6:8]) & 0x3fff), true
	case "VP8L":
		// A signature byte, then width-1 in the low 14 bits.
		if len(payload) < 5 || payload[0] != 0x2f {
			return 0, false
		}
		return int(binary.LittleEndian.Uint32(payload[1:5])&0x3fff) + 1, true
	case "VP8X":
		// Flags and reserved bytes, then the canvas width-1 as 24 bits.
		if len(payload) < 10 {
			return 0, false
		}
		return (int(payload[4]) | int(payload[5])<<8 | int(payload[6])<<16) + 1, true
	}
	return 0, false
}

// CheckVoiceClip refuses a Voice Clip that is over the size limit, is not Opus in an Ogg
// stream, or plays for longer than MaxVoiceClipSeconds. The size is checked first. The
// length is the granule position of the last page that ends a packet, less the pre-skip
// the first page declares, at 48 kHz (RFC 7845); the audio is never decoded.
func CheckVoiceClip(data []byte) error {
	if len(data) > MaxVoiceClipBytes {
		return ErrVoiceClipTooLarge
	}
	samples, ok := opusSamples(data)
	if !ok {
		return ErrVoiceClipNotOpus
	}
	if samples > MaxVoiceClipSeconds*opusSampleRate {
		return ErrVoiceClipTooLong
	}
	return nil
}

// oggHeaderLen is the fixed part of an Ogg page header, before its segment table.
const oggHeaderLen = 27

// opusSamples walks the Ogg pages of data and returns how many samples the Opus stream
// plays. ok is false when it is not a well-formed Opus-in-Ogg stream: a page that does not
// parse, bytes after the last page, a first packet that is not an OpusHead, no page that
// ends a packet, a granule position below -1, or a chained stream (a page of another
// logical stream, or a second OpusHead). The checksums are not verified.
func opusSamples(data []byte) (samples int64, ok bool) {
	var preSkip int64
	granule, haveGranule := int64(0), false
	var serial uint32
	for first := true; len(data) > 0; first = false {
		if len(data) < oggHeaderLen || !bytes.Equal(data[:4], []byte("OggS")) || data[4] != 0 {
			return 0, false
		}
		segments := int(data[26])
		if len(data) < oggHeaderLen+segments {
			return 0, false
		}
		size := oggHeaderLen + segments
		for _, n := range data[oggHeaderLen : oggHeaderLen+segments] {
			size += int(n)
		}
		if len(data) < size {
			return 0, false
		}
		body := data[oggHeaderLen+segments : size]
		if pageSerial := binary.LittleEndian.Uint32(data[14:18]); first {
			serial = pageSerial
		} else if pageSerial != serial || data[5]&0x02 != 0 {
			return 0, false // a chained stream: the duration would be of the wrong one
		}
		if first {
			// OpusHead: magic, version, channels, pre-skip (16 bits), then the rate, gain
			// and channel mapping.
			if len(body) < 19 || !bytes.Equal(body[:8], []byte("OpusHead")) {
				return 0, false
			}
			preSkip = int64(binary.LittleEndian.Uint16(body[10:12]))
		}
		if !first && data[5]&0x01 == 0 && bytes.HasPrefix(body, []byte("OpusHead")) {
			return 0, false // a second stream begun without its own serial number
		}
		// A granule position of -1 means no packet ends on this page; below that is nonsense.
		g := int64(binary.LittleEndian.Uint64(data[6:14]))
		if g < -1 {
			return 0, false
		}
		if g != -1 {
			granule, haveGranule = g, true
		}
		data = data[size:]
	}
	if !haveGranule {
		return 0, false
	}
	return max(granule-preSkip, 0), true
}
