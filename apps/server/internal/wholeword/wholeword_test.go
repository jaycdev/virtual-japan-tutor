package wholeword

import "testing"

// The blank covers the whole inflected word; where its end can't be told, the
// word is not located at all.
func TestFind(t *testing.T) {
	cases := []struct {
		text, spelling, want string // want "" = not located
	}{
		{"駅まで行ってください。", "行っ", "行って"},
		{"彼は学校へ行っている。", "行っ", "行って"},
		{"昨日、京都へ行った。", "行っ", "行った"},
		{"もう行っちゃった。", "行っ", "行っちゃった"},
		{"毎日学校へ行ってる。", "行っ", "行ってる"},
		{"朝ご飯を食べました。", "食べ", "食べました"},
		{"何も食べたくなかった。", "食べ", "食べたくなかった"},
		{"野菜を食べさせられた。", "食べ", "食べさせられた"},
		{"もう行かなくちゃ。", "行か", "行かなくちゃ"},
		{"昨日は行きませんでした。", "行き", "行きませんでした"},
		{"私は行きません。", "行き", "行きません"},
		{"雨が降ったら帰ります。", "降っ", "降ったら"},
		{"本を読んだり寝たりした。", "読ん", "読んだり"},
		{"一緒に帰ろう。", "帰ろ", "帰ろう"},
		{"早く行けば間に合う。", "行け", "行けば"},
		{"昨日は暑かったです。", "暑かっ", "暑かった"},
		{"今日は暑くないね。", "暑く", "暑くない"},
		{"早く起きる。", "早く", "早く"},
		{"明日は雨が降るだろう。", "降る", "降る"},
		{"この本は面白いです。", "面白い", "面白い"},
		{"毎晩日本語を勉強した。", "勉強", "勉強"},
		{"私は学生です。", "学生", "学生"},
		{"映画を見に行く。", "見", "見"},
		{"本を読み、寝た。", "読み", "読み"},
		{"ゆっくり話してください。", "話し", "話して"},

		{"昨日は食べすぎた。", "食べ", ""},
		{"雨が降り始めた。", "降り", ""},
		{"漢字の読み方を忘れた。", "忘れ", "忘れた"},
		{"雨が降りそうだ。", "降り", ""},
		{"こちらでお待ちください。", "待ち", ""},
		// kagome splits ちゃい apart here, which would blank half of it.
		{"大変なことになっちゃいました。", "なっ", ""},
		// Not a word of its own here, repeated, or gone from the text.
		{"日本語を話す。", "本", ""},
		{"人が人を見る。", "人", ""},
		{"行って、また行った。", "行っ", ""},
		{"こんにちは。", "学校", ""},
		{"こんにちは。", "", ""},
	}
	for _, c := range cases {
		got, ok := Find(c.text, c.spelling)
		if got.Surface != c.want || ok != (c.want != "") {
			t.Errorf("Find(%q, %q) = %q, %v; want %q", c.text, c.spelling, got.Surface, ok, c.want)
			continue
		}
		if ok && string([]rune(c.text)[got.Start:got.End]) != got.Surface {
			t.Errorf("Find(%q, %q): offsets %d-%d", c.text, c.spelling, got.Start, got.End)
		}
	}
}

func TestFindReadings(t *testing.T) {
	got, ok := Find("駅まで行ってください。", "行っ")
	if !ok || got.Reading != "イッテ" || got.Base != "行く" || got.BaseReading != "イク" {
		t.Fatalf("Find = %+v, %v", got, ok)
	}
}
