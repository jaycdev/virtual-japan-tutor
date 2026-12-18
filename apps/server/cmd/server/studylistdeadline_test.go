package main

import (
	"testing"
	"time"
)

func TestStudyListDeadlineSitsBelowTheWriteTimeout(t *testing.T) {
	for _, tc := range []struct{ write, want time.Duration }{
		{30 * time.Second, 25 * time.Second},
		{60 * time.Second, 55 * time.Second},
		{8 * time.Second, 4 * time.Second}, // a tight timeout keeps half of it
		{0, 0},                             // no write timeout: the service's own default
	} {
		if got := studyListDeadline(tc.write); got != tc.want {
			t.Errorf("studyListDeadline(%v) = %v, want %v", tc.write, got, tc.want)
		}
		if tc.write > 0 && studyListDeadline(tc.write) >= tc.write {
			t.Errorf("deadline %v is not below the write timeout %v", studyListDeadline(tc.write), tc.write)
		}
	}
}
