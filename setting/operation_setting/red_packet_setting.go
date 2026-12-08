package operation_setting

import (
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/config"
)

const (
	DefaultRedPacketMinAmount  = 600.0
	DefaultRedPacketMaxAmount  = 6000.0
	DefaultRedPacketDailyLimit = 1
	DefaultRedPacketMaxCount   = 100
)

// RedPacketSetting controls user balance red packet issuance and HTTP webhook notification.
type RedPacketSetting struct {
	Enabled             bool    `json:"enabled"`
	MinAmount           float64 `json:"min_amount"`
	MaxAmount           float64 `json:"max_amount"`
	DailyLimit          int     `json:"daily_limit"`
	MaxCount            int     `json:"max_count"`
	WebhookEnabled      bool    `json:"webhook_enabled"`
	WebhookURL          string  `json:"webhook_url"`
	WebhookMethod       string  `json:"webhook_method"`
	WebhookToken        string  `json:"webhook_token"`
	WebhookBodyTemplate string  `json:"webhook_body_template"`
}

var redPacketSetting = RedPacketSetting{
	Enabled:        true,
	MinAmount:      DefaultRedPacketMinAmount,
	MaxAmount:      DefaultRedPacketMaxAmount,
	DailyLimit:     DefaultRedPacketDailyLimit,
	MaxCount:       DefaultRedPacketMaxCount,
	WebhookEnabled: false,
	WebhookMethod:  "POST",
}

func init() {
	config.GlobalConfig.Register("red_packet_setting", &redPacketSetting)
}

// GetRedPacketSetting returns a consistent snapshot of the current red packet configuration.
func GetRedPacketSetting() RedPacketSetting {
	common.OptionMapRWMutex.RLock()
	defer common.OptionMapRWMutex.RUnlock()
	s := redPacketSetting
	if s.MinAmount <= 0 {
		s.MinAmount = DefaultRedPacketMinAmount
	}
	if s.MaxAmount <= 0 {
		s.MaxAmount = DefaultRedPacketMaxAmount
	}
	if s.DailyLimit <= 0 {
		s.DailyLimit = DefaultRedPacketDailyLimit
	}
	if s.MaxCount <= 0 {
		s.MaxCount = DefaultRedPacketMaxCount
	}
	if s.WebhookMethod == "" {
		s.WebhookMethod = "POST"
	}
	return s
}

// RedPacketDisplayUnitsPerUSD returns how many site display units correspond to 1 USD.
// In TOKENS mode it returns QuotaPerUnit.
func RedPacketDisplayUnitsPerUSD() float64 {
	if GetQuotaDisplayType() == QuotaDisplayTypeTokens {
		return common.QuotaPerUnit
	}
	rate := GetUsdToCurrencyRate(USDExchangeRate)
	if rate <= 0 || math.IsNaN(rate) || math.IsInf(rate, 0) {
		return 1
	}
	return rate
}

// RedPacketMinQuota converts the configured minimum display amount (default 600) into quota units.
func RedPacketMinQuota() int64 {
	s := GetRedPacketSetting()
	minAmount := s.MinAmount
	if minAmount <= 0 {
		minAmount = DefaultRedPacketMinAmount
	}
	return redPacketDisplayAmountToQuota(minAmount)
}

// RedPacketMaxQuota converts the configured maximum display amount (default 6000) into quota units.
func RedPacketMaxQuota() int64 {
	s := GetRedPacketSetting()
	maxAmount := s.MaxAmount
	if maxAmount <= 0 {
		maxAmount = DefaultRedPacketMaxAmount
	}
	return redPacketDisplayAmountToQuota(maxAmount)
}

func redPacketDisplayAmountToQuota(amount float64) int64 {
	if GetQuotaDisplayType() == QuotaDisplayTypeTokens {
		q := int64(math.Round(amount))
		if q < 1 {
			return 1
		}
		if q > int64(common.MaxWalletQuota) {
			return int64(common.MaxWalletQuota)
		}
		return q
	}
	rate := RedPacketDisplayUnitsPerUSD()
	q := math.Round((amount / rate) * common.QuotaPerUnit)
	if q < 1 {
		return 1
	}
	if q > float64(common.MaxWalletQuota) {
		return int64(common.MaxWalletQuota)
	}
	return int64(q)
}

// FormatRedPacketAmount formats a quota amount into display number string, symbol, and combined string.
func FormatRedPacketAmount(quota int64) (amount string, symbol string, formatted string) {
	if GetQuotaDisplayType() == QuotaDisplayTypeTokens {
		amount = strconv.FormatInt(quota, 10)
		return amount, "", amount
	}
	rate := RedPacketDisplayUnitsPerUSD()
	val := (float64(quota) / common.QuotaPerUnit) * rate
	rounded := math.Round(val*10000) / 10000
	amount = strconv.FormatFloat(rounded, 'f', -1, 64)
	symbol = GetCurrencySymbol()
	if symbol == "" {
		return amount, "", amount
	}
	return amount, symbol, symbol + amount
}

// ValidateRedPacketOption validates red_packet_setting.* updates before persistence.
func ValidateRedPacketOption(key string, value string) error {
	switch key {
	case "red_packet_setting.enabled", "red_packet_setting.webhook_enabled":
		if value != "true" && value != "false" {
			return common.NewMessage("Invalid parameters")
		}
	case "red_packet_setting.min_amount":
		v, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 1 || v > 1e9 {
			return common.NewMessage("Minimum red packet amount must be between 1 and 1000000000")
		}
	case "red_packet_setting.max_amount":
		v, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 1 || v > 1e9 {
			return common.NewMessage("Maximum red packet amount must be between 1 and 1000000000")
		}
	case "red_packet_setting.daily_limit":
		v, err := strconv.Atoi(strings.TrimSpace(value))
		if err != nil || v < 1 || v > 1000 {
			return common.NewMessage("Daily red packet limit must be between 1 and 1000")
		}
	case "red_packet_setting.max_count":
		v, err := strconv.Atoi(strings.TrimSpace(value))
		if err != nil || v < 1 || v > 1000 {
			return common.NewMessage("Maximum shares per red packet must be between 1 and 1000")
		}
	case "red_packet_setting.webhook_url":
		trimmed := strings.TrimSpace(value)
		if trimmed == "" {
			return nil
		}
		if len(trimmed) > 2048 || strings.ContainsAny(trimmed, "\r\n\t") {
			return common.NewMessage("Invalid webhook URL")
		}
		parsed, err := url.ParseRequestURI(trimmed)
		if err != nil || parsed.Host == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") {
			return common.NewMessage("Webhook URL must start with http:// or https://")
		}
	case "red_packet_setting.webhook_method":
		method := strings.ToUpper(strings.TrimSpace(value))
		if method != "POST" && method != "GET" {
			return common.NewMessage("Webhook HTTP method must be POST or GET")
		}
	case "red_packet_setting.webhook_token":
		if len(value) > 1024 || strings.ContainsAny(value, "\r\n") {
			return common.NewMessage("Invalid webhook token")
		}
	case "red_packet_setting.webhook_body_template":
		trimmed := strings.TrimSpace(value)
		if len(trimmed) > 8192 {
			return common.NewMessage("Webhook payload template is too long")
		}
		if trimmed != "" {
			sample := RenderRedPacketTemplate(trimmed, map[string]string{
				"event":            "red_packet.created",
				"code":             "sample",
				"sender_name":      "Alice",
				"sender_username":  "alice",
				"sender_avatar":    "",
				"amount":           "600",
				"formatted_amount": "🍥600",
				"currency_symbol":  "🍥",
				"type":             "random",
				"type_label":       "拼手气红包",
				"greeting":         "恭喜发财",
				"packet_date":      "2026-12-04",
				"link":             "https://example.com/wallet?red_packet=sample",
				"message":          "sample",
			}, map[string]int64{
				"id":          1,
				"sender_id":   1,
				"total_quota": 300000000,
				"count":       10,
				"created_at":  1700000000,
			})
			var parsed any
			if err := common.UnmarshalJsonStr(sample, &parsed); err != nil {
				return fmt.Errorf("invalid webhook JSON template: %w", err)
			}
		}
	}
	return nil
}

// RenderRedPacketTemplate substitutes {{placeholder}} tokens safely into a JSON template.
func RenderRedPacketTemplate(tmpl string, strVars map[string]string, numVars map[string]int64) string {
	replacements := make([]string, 0, (len(strVars)+len(numVars))*2)
	for k, v := range strVars {
		encoded, err := common.Marshal(v)
		escapedInner := ""
		if err == nil && len(encoded) >= 2 {
			escapedInner = string(encoded[1 : len(encoded)-1])
		}
		replacements = append(replacements, "{{"+k+"}}", escapedInner)
	}
	for k, v := range numVars {
		replacements = append(replacements, "{{"+k+"}}", strconv.FormatInt(v, 10))
	}
	return strings.NewReplacer(replacements...).Replace(tmpl)
}
