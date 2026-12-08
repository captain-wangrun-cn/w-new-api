package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func GetUserLeaderboard(c *gin.Context) {
	period := c.DefaultQuery("period", "week")
	metric := c.DefaultQuery("metric", "tokens")
	result, err := service.GetUserLeaderboard(period, metric, c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data":    result,
	})
}
