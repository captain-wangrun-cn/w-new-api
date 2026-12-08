package console_setting

import "github.com/QuantumNous/new-api/setting/config"

type ConsoleSetting struct {
	ApiInfo              string `json:"api_info"`              // 控制台 API 信息 (JSON 数组字符串)
	UptimeKumaGroups     string `json:"uptime_kuma_groups"`    // Uptime Kuma 分组配置 (JSON 数组字符串)
	Announcements        string `json:"announcements"`         // 系统公告 (JSON 数组字符串)
	FAQ                  string `json:"faq"`                   // 常见问题 (JSON 数组字符串)
	ApiInfoEnabled       bool   `json:"api_info_enabled"`      // 是否启用 API 信息面板
	UptimeKumaEnabled    bool   `json:"uptime_kuma_enabled"`   // 是否启用 Uptime Kuma 面板
	AnnouncementsEnabled bool   `json:"announcements_enabled"` // 是否启用系统公告面板
	FAQEnabled           bool   `json:"faq_enabled"`           // 是否启用常见问答面板

	SetupGuideEnabled           bool   `json:"setup_guide_enabled"`          // 是否启用设置引导面板
	PerformanceHealthEnabled    bool   `json:"performance_health_enabled"`   // 是否启用性能与健康状况面板
	UpstreamQuotaEnabled        bool   `json:"upstream_quota_enabled"`       // 是否启用上游额度面板
	UpstreamQuotaProviders      string `json:"upstream_quota_providers"`     // 上游额度展示的供应商筛选 (JSON 数组字符串)
	UpstreamQuotaModelTypes     string `json:"upstream_quota_model_types"`   // 上游额度展示的模型类型筛选 (JSON 数组字符串)
	UpstreamQuotaDisplayNames   string `json:"upstream_quota_display_names"` // 上游额度展示的模型类型显示别名 (JSON 对象字符串)
	UpstreamQuotaBaseURL        string `json:"upstream_quota_base_url"`
	UpstreamQuotaAPIKey         string `json:"upstream_quota_api_key"`
	UpstreamQuotaRefreshSeconds int    `json:"upstream_quota_refresh_seconds"`
}

// 上游额度面板支持的固定供应商 ID 与模型类型 ID。
var (
	UpstreamQuotaProviderIDs  = []string{"codex", "antigravity", "xai", "other"}
	UpstreamQuotaModelTypeIDs = []string{"codex", "claude-gpt", "gemini", "gemini-argon", "other"}
)

// UpstreamQuotaSelectionAll 表示不过滤的通配选择。
const UpstreamQuotaSelectionAll = "*"

// UpstreamQuotaDisplayNameKeys 是显示别名支持的固定模型类型 ID（codex/xai 由前端映射为 GPT/Grok）。
var UpstreamQuotaDisplayNameKeys = []string{"codex", "claude-gpt", "gemini", "gemini-argon", "xai", "other"}

// 默认配置
var defaultConsoleSetting = ConsoleSetting{
	ApiInfo:              "",
	UptimeKumaGroups:     "",
	Announcements:        "",
	FAQ:                  "",
	ApiInfoEnabled:       true,
	UptimeKumaEnabled:    true,
	AnnouncementsEnabled: true,
	FAQEnabled:           true,

	SetupGuideEnabled:           true,
	PerformanceHealthEnabled:    true,
	UpstreamQuotaEnabled:        true,
	UpstreamQuotaProviders:      `["*"]`,
	UpstreamQuotaModelTypes:     `["*"]`,
	UpstreamQuotaDisplayNames:   `{}`,
	UpstreamQuotaRefreshSeconds: 300,
}

// 全局实例
var consoleSetting = defaultConsoleSetting

func init() {
	// 注册到全局配置管理器，键名为 console_setting
	config.GlobalConfig.Register("console_setting", &consoleSetting)
}

// GetConsoleSetting 获取 ConsoleSetting 配置实例
func GetConsoleSetting() *ConsoleSetting {
	return &consoleSetting
}
