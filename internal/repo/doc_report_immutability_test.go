package repo

import (
	"go/ast"
	"go/parser"
	"go/token"
	"path/filepath"
	"strings"
	"testing"
)

// Check the model passed to Save/Delete and receivers chained through Model.
// Resolve local values to their declaration so Save(&release) is covered too.
func TestDocReportImmutability(t *testing.T) {
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	immutable := map[string]bool{"docReportBlob": true, "docReportRevision": true, "docReportRelease": true}
	for _, path := range files {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		fs := token.NewFileSet()
		f, err := parser.ParseFile(fs, path, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		var frozen func(ast.Expr) bool
		frozen = func(expr ast.Expr) bool {
			switch n := expr.(type) {
			case *ast.UnaryExpr:
				return frozen(n.X)
			case *ast.CompositeLit:
				return frozen(n.Type)
			case *ast.StarExpr:
				return frozen(n.X)
			case *ast.Ident:
				if immutable[n.Name] {
					return true
				}
				if n.Obj == nil {
					return false
				}
				switch decl := n.Obj.Decl.(type) {
				case *ast.Field:
					return frozen(decl.Type)
				case *ast.ValueSpec:
					return frozen(decl.Type)
				case *ast.AssignStmt:
					for i, l := range decl.Lhs {
						id, ok := l.(*ast.Ident)
						if !ok || id.Obj != n.Obj || i >= len(decl.Rhs) {
							continue
						}
						return frozen(decl.Rhs[i])
					}
				}
			case *ast.CallExpr:
				if sel, ok := n.Fun.(*ast.SelectorExpr); ok {
					if sel.Sel.Name == "Model" && len(n.Args) > 0 && frozen(n.Args[0]) {
						return true
					}
					return frozen(sel.X)
				}
			}
			return false
		}
		ast.Inspect(f, func(n ast.Node) bool {
			c, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			fn, ok := c.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			switch fn.Sel.Name {
			case "Update", "Updates", "UpdateColumn", "UpdateColumns", "Save", "Delete":
				for _, arg := range append([]ast.Expr{fn.X}, c.Args...) {
					if frozen(arg) {
						t.Errorf("%s: immutable report model passed to %s", fs.Position(c.Pos()), fn.Sel.Name)
						break
					}
				}
			}
			return true
		})
	}
}
