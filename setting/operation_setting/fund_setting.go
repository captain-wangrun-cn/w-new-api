package operation_setting

import (
	"errors"
	"math"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// 资金管理（站长资金台账）成本口径设置。
// FundCostMode 决定每 $1 额度的上游成本折算方式：
//   - unit_price: 按采购单价 FundCostUnitPrice（¥/$1 额度）
//   - ratio:      按售价比例 FundCostRatio（Price 的百分比）
const (
	FundCostModeUnitPrice = "unit_price"
	FundCostModeRatio     = "ratio"
)

var (
	FundCostMode      = FundCostModeUnitPrice
	FundCostUnitPrice = 0.0
	FundCostRatio     = 100.0

	// FundUpstreamCustom 站长自定义的上游价格源 JSON 数组，用于成本同步：
	// [{"name":"...","base_url":"https://...","endpoint":"/api/pricing"}]
	FundUpstreamCustom      = "[]"
	FundUpstreamConversions = "{}"
	FundCostSync            = `{"enabled":false,"interval_minutes":60,"channel_ids":[]}`
	// FundChannelCredentials stores upstream dashboard tokens keyed by channel ID.
	FundChannelCredentials = "{}"
	// FundUpstreamModelMappings maps local billing model names to upstream pricing model names.
	FundUpstreamModelMappings = "{}"
)

type FundCostSyncConfig struct {
	Enabled         bool  `json:"enabled"`
	IntervalMinutes int   `json:"interval_minutes"`
	ChannelIDs      []int `json:"channel_ids"`
}

func GetFundCostSyncConfig() FundCostSyncConfig {
	value := FundCostSyncConfig{IntervalMinutes: 60}
	_ = common.Unmarshal([]byte(FundCostSync), &value)
	return value
}

// FundUpstreamConversion converts an upstream accounting credit into CNY.
// SourceUnitsPerCredit identifies how many upstream coins one API pricing credit represents.
type FundUpstreamConversion struct {
	TargetCurrency       string  `json:"target_currency"`
	Rate                 float64 `json:"rate"`
	SourceUnitsPerCredit float64 `json:"source_units_per_credit"`
}

func (conversion FundUpstreamConversion) CNYPerCredit() (float64, error) {
	if conversion.Rate <= 0 || !isFiniteFundConversion(conversion.Rate) || conversion.SourceUnitsPerCredit <= 0 || !isFiniteFundConversion(conversion.SourceUnitsPerCredit) {
		return 0, errors.New("Invalid upstream currency conversion")
	}
	rate := conversion.Rate * conversion.SourceUnitsPerCredit
	switch conversion.TargetCurrency {
	case "cny":
	case "site_currency":
		// Use the actual recharge purchase price, not the display exchange rate,
		// to express the procurement cost in CNY.
		units := FundSiteUnitsPerCredit()
		if units <= 0 || !isFiniteFundConversion(units) || Price <= 0 || !isFiniteFundConversion(Price) {
			return 0, errors.New("Configure the site currency purchase price before converting upstream costs")
		}
		rate *= Price / units
	default:
		return 0, errors.New("Invalid upstream currency conversion")
	}
	if rate <= 0 || !isFiniteFundConversion(rate) {
		return 0, errors.New("Invalid upstream currency conversion")
	}
	return rate, nil
}

func FundSiteUnitsPerCredit() float64 {
	if GetQuotaDisplayType() == QuotaDisplayTypeTokens {
		return common.QuotaPerUnit
	}
	return GetUsdToCurrencyRate(USDExchangeRate)
}

func isFiniteFundConversion(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value <= 1e12
}

// FundCustomUpstream 自定义上游价格源条目。
type FundCustomUpstream struct {
	Name     string `json:"name"`
	BaseURL  string `json:"base_url"`
	Endpoint string `json:"endpoint"`
	// Key 可选，用于需要鉴权的定价接口；New API 受保护 /api/pricing 需要
	// 目标站签发的 dashboard 访问令牌（nap_ 前缀），渠道供应商密钥无效。
	Key string `json:"key,omitempty"`
	// KeyConfigured 标记该条目已配置 Key；读取接口用掩码返回。
	KeyConfigured bool `json:"key_configured,omitempty"`
	// ClearKey 请求时为 true 表示删除已保存的 Key；不持久化。
	ClearKey bool `json:"clear_key,omitempty"`
}

// FundUnitCost 返回当前成本口径下每 $1 额度的上游成本（¥）。
func FundUnitCost() float64 {
	if FundCostMode == FundCostModeRatio {
		return Price * FundCostRatio / 100
	}
	return FundCostUnitPrice
}

// ValidateFundCostOption 校验资金管理三个选项的取值范围，供 model.validateOptionValue 调用。
func ValidateFundCostOption(key string, value string) error {
	switch key {
	case "FundCostMode":
		if value != FundCostModeUnitPrice && value != FundCostModeRatio {
			return errors.New("invalid fund cost mode")
		}
	case "FundCostUnitPrice":
		v, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 1e7 {
			return errors.New("invalid fund cost unit price")
		}
	case "FundCostRatio":
		v, err := strconv.ParseFloat(value, 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 100 {
			return errors.New("invalid fund cost ratio")
		}
	case "FundCostSync":
		var config FundCostSyncConfig
		if err := common.Unmarshal([]byte(value), &config); err != nil || config.IntervalMinutes < 5 || config.IntervalMinutes > 10080 || len(config.ChannelIDs) > 100 {
			return errors.New("Invalid cost synchronization configuration")
		}
		for _, id := range config.ChannelIDs {
			if id <= 0 {
				return errors.New("Invalid cost synchronization configuration")
			}
		}
	case "FundChannelCredentials":
		var credentials map[string]string
		if err := common.Unmarshal([]byte(value), &credentials); err != nil || len(credentials) > 1000 {
			return errors.New("invalid channel credentials")
		}
		for id, key := range credentials {
			parsedID, err := strconv.Atoi(id)
			if err != nil || parsedID <= 0 || len(key) > 500 || strings.ContainsAny(key, "\r\n") {
				return errors.New("invalid channel credentials")
			}
		}
	case "FundUpstreamModelMappings":
		var mappings map[string]string
		if err := common.Unmarshal([]byte(value), &mappings); err != nil || len(mappings) > 5000 {
			return errors.New("invalid upstream model mappings")
		}
		for local, upstream := range mappings {
			if strings.TrimSpace(local) == "" || len(local) > 255 || strings.TrimSpace(upstream) == "" || len(upstream) > 255 {
				return errors.New("invalid upstream model mappings")
			}
		}
	case "FundUpstreamConversions":
		var conversions map[string]FundUpstreamConversion
		if err := common.Unmarshal([]byte(value), &conversions); err != nil {
			return errors.New("Invalid upstream currency conversion")
		}
		if len(conversions) > 100 {
			return errors.New("Invalid upstream currency conversion")
		}
		for name, conversion := range conversions {
			if strings.TrimSpace(name) == "" || len(name) > 150 || (conversion.TargetCurrency != "cny" && conversion.TargetCurrency != "site_currency") || conversion.Rate <= 0 || !isFiniteFundConversion(conversion.Rate) || conversion.SourceUnitsPerCredit <= 0 || !isFiniteFundConversion(conversion.SourceUnitsPerCredit) {
				return errors.New("Invalid upstream currency conversion")
			}
		}
	case "FundUpstreamCustom":
		var upstreams []FundCustomUpstream
		if err := common.Unmarshal([]byte(value), &upstreams); err != nil {
			return errors.New("invalid fund upstream list")
		}
		if len(upstreams) > 20 {
			return errors.New("too many fund custom upstreams")
		}
		for _, upstream := range upstreams {
			if strings.TrimSpace(upstream.Name) == "" || strings.TrimSpace(upstream.BaseURL) == "" || len(upstream.BaseURL) > 500 || len(upstream.Name) > 100 || len(upstream.Endpoint) > 200 || len(upstream.Key) > 500 {
				return errors.New("invalid fund custom upstream entry")
			}
		}
	}
	return nil
}
