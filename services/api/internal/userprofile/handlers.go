package userprofile

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/revalon/api/internal/middleware"
	"github.com/revalon/api/pkg/httpx"
)

// Register wires GET/PUT /api/v1/me/profile onto the v1 group.
func Register(g *gin.RouterGroup, store *Store, auth gin.HandlerFunc) {
	if store == nil {
		return
	}
	me := g.Group("/me", auth)
	me.GET("/profile", func(c *gin.Context) {
		uid := middleware.UserIDFrom(c)
		if uid == "" {
			httpx.AbortJSON(c, httpx.ErrUnauthorized)
			return
		}
		name, ok, err := store.GetDisplayName(c.Request.Context(), uid)
		if err != nil {
			httpx.AbortFromError(c, err, "profile load failed")
			return
		}
		if !ok {
			c.JSON(http.StatusOK, gin.H{"displayName": nil})
			return
		}
		c.JSON(http.StatusOK, gin.H{"displayName": name})
	})

	me.PUT("/profile", func(c *gin.Context) {
		uid := middleware.UserIDFrom(c)
		if uid == "" {
			httpx.AbortJSON(c, httpx.ErrUnauthorized)
			return
		}
		var body struct {
			DisplayName string `json:"displayName"`
		}
		if err := c.ShouldBindJSON(&body); err != nil {
			httpx.AbortJSON(c, httpx.New(http.StatusBadRequest, "bad_json", err.Error()))
			return
		}
		normalised, verr := NormalizeDisplayName(body.DisplayName)
		if verr != nil {
			httpx.AbortJSON(c, verr)
			return
		}
		if err := store.UpsertDisplayName(c.Request.Context(), uid, normalised); err != nil {
			httpx.AbortFromError(c, err, "profile save failed")
			return
		}
		c.JSON(http.StatusOK, gin.H{"displayName": normalised})
	})
}
