package docreport

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"path/filepath"
	"strings"
	"unicode/utf8"
)

const MaxTextBytes = 2 << 20
const maxDocXML = 16 << 20

func clipText(s string) (string, string) {
	if len(s) <= MaxTextBytes {
		return s, "ok"
	}
	n := MaxTextBytes
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n], "truncated"
}
func ExtractMaterial(name, mime string, data []byte) (string, string) {
	ext := strings.ToLower(filepath.Ext(name))
	if ext == ".docx" {
		return extractWord(data)
	}
	if ext == ".pdf" || strings.HasPrefix(mime, "image/") {
		return "", "unsupported"
	}
	if ext != ".txt" && ext != ".md" && ext != ".csv" && ext != ".json" && !strings.HasPrefix(mime, "text/") && mime != "application/json" {
		return "", "unsupported"
	}
	if !utf8.Valid(data) || bytes.ContainsRune(data, 0) {
		return "", "unsupported"
	}
	return clipText(string(data))
}
func extractWord(data []byte) (string, string) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", "unsupported"
	}
	for _, f := range z.File {
		if f.Name != "word/document.xml" {
			continue
		}
		if f.UncompressedSize64 > maxDocXML {
			return "", "unsupported"
		}
		body, err := f.Open()
		if err != nil {
			return "", "unsupported"
		}
		defer body.Close()
		limited := &io.LimitedReader{R: body, N: maxDocXML + 1}
		d := xml.NewDecoder(limited)
		var out strings.Builder
		inText := false
		for {
			t, err := d.Token()
			if err == io.EOF {
				break
			}
			if err != nil {
				return "", "unsupported"
			}
			switch v := t.(type) {
			case xml.StartElement:
				inText = v.Name.Local == "t"
			case xml.EndElement:
				inText = false
				if v.Name.Local == "p" {
					out.WriteByte('\n')
				}
			case xml.CharData:
				if inText {
					out.Write(v)
				}
			}
		}
		if limited.N == 0 {
			return "", "unsupported"
		}
		return clipText(strings.TrimSuffix(out.String(), "\n"))
	}
	return "", "unsupported"
}
