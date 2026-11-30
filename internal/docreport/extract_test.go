package docreport

import (
	"archive/zip"
	"bytes"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestExtractReportMaterials(t *testing.T) {
	var word bytes.Buffer
	z := zip.NewWriter(&word)
	entry, err := z.Create("word/document.xml")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = entry.Write([]byte("<document><p><t>段一</t><t>段二</t></p><p><t>尾</t></p></document>")); err != nil {
		t.Fatal(err)
	}
	if err = z.Close(); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name         string
		data         []byte
		want, status string
	}{
		{"notes.txt", []byte("说明"), "说明", "ok"}, {"source.md", []byte("**证据**"), "**证据**", "ok"}, {"evidence.docx", word.Bytes(), "段一段二\n尾", "ok"}, {"draft.pdf", []byte("%PDF-1.4"), "", "unsupported"}, {"sample.txt", []byte{0xff}, "", "unsupported"},
	} {
		got, status := ExtractMaterial(tc.name, "application/octet-stream", tc.data)
		if got != tc.want || status != tc.status {
			t.Fatalf("%s: %q %s", tc.name, got, status)
		}
	}
	got, status := ExtractMaterial("large.txt", "text/plain", []byte(strings.Repeat("测", MaxTextBytes/3+2)))
	if !utf8.ValidString(got) || len(got) > MaxTextBytes || status != "truncated" {
		t.Fatal(status, len(got))
	}
}
