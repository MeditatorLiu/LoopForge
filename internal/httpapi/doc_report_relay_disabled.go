//go:build !relay_test_adapter

package httpapi

import "github.com/gin-gonic/gin"

func registerReportRelay(*gin.Engine, *deps) bool { return false }
