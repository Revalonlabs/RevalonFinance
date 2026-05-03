package middleware

import (
	"time"

	"github.com/gin-contrib/requestid"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

// AccessLog logs every request with structured fields (request id, status, ms,
// path, address) per system design §14.4.
func AccessLog(log *zap.Logger) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		c.Next()
		dur := time.Since(start)
		fields := []zap.Field{
			zap.String("request_id", requestid.Get(c)),
			zap.Int("status", c.Writer.Status()),
			zap.Int64("dur_ms", dur.Milliseconds()),
			zap.String("method", c.Request.Method),
			zap.String("path", c.FullPath()),
			zap.String("ip", c.ClientIP()),
		}
		if a := AddressFrom(c); a != "" {
			fields = append(fields, zap.String("address", a))
		}
		if len(c.Errors) > 0 {
			fields = append(fields, zap.String("err", c.Errors.String()))
			log.Error("http", fields...)
			return
		}
		log.Info("http", fields...)
	}
}
