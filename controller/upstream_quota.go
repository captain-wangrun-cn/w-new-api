package controller

import (
	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/console_setting"

	"github.com/gin-gonic/gin"
)

func GetUpstreamQuota(c *gin.Context) {
	cs := console_setting.GetConsoleSetting()
	if !cs.UpstreamQuotaEnabled {
		common.ApiSuccess(c, service.UpstreamQuotaSnapshot{Providers: []service.UpstreamQuotaProvider{}})
		return
	}
	snapshot, err := service.GetUpstreamQuota(c.Request.Context())
	if err != nil {
		snapshot.Stale = true
		if snapshot.Error == "" {
			snapshot.Error = "Upstream quota is temporarily unavailable"
		}
	}
	snapshot = service.FilterUpstreamQuotaSnapshot(snapshot, cs.UpstreamQuotaProviders, cs.UpstreamQuotaModelTypes)
	snapshot.DisplayNames = console_setting.GetUpstreamQuotaDisplayNames()
	common.ApiSuccess(c, snapshot)
}
