package model

import (
	"cmp"
	"errors"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting/billing_setting"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"gorm.io/gorm"
)

// 资金管理：站长资金台账。用户充值进入站长收款账户（小号）后，站长按需提取
// 利润、动用本金充值上游；本模块提供手动记账流水与自动收支汇总，用于区分
// 本金与利润。所有金额均为人民币（¥）。

const (
	FundEntryTypeIncomeExtra      = "income_extra"      // 补录收入（站外收款等）
	FundEntryTypeProfitWithdraw   = "profit_withdraw"   // 利润提取
	FundEntryTypeUpstreamRecharge = "upstream_recharge" // 上游充值支出
	FundEntryTypeAdjustment       = "adjustment"        // 调整（对账修正，可正可负）
)

// fundCNYProviders 计入人民币收入的支付渠道；空串为历史易支付订单。
// 其他渠道（如 stripe）计价货币不同，仅在渠道明细中展示，不计入收入合计。
var fundCNYProviders = []string{"epay", ""}

var ErrFundEntryInvalid = errors.New("Invalid fund entry")

type FundEntry struct {
	Id         int     `json:"id" gorm:"primaryKey"`
	EntryType  string  `json:"entry_type" gorm:"type:varchar(30);index;not null"`
	Amount     float64 `json:"amount" gorm:"not null"`
	Note       string  `json:"note" gorm:"type:varchar(255)"`
	CreateTime int64   `json:"create_time" gorm:"bigint;not null"`
	OperatorId int     `json:"operator_id" gorm:"not null"`
}

func validateFundEntry(entry *FundEntry) error {
	if entry.EntryType != FundEntryTypeIncomeExtra &&
		entry.EntryType != FundEntryTypeProfitWithdraw &&
		entry.EntryType != FundEntryTypeUpstreamRecharge &&
		entry.EntryType != FundEntryTypeAdjustment {
		return ErrFundEntryInvalid
	}
	if math.IsNaN(entry.Amount) || math.IsInf(entry.Amount, 0) || math.Abs(entry.Amount) > 1e12 {
		return ErrFundEntryInvalid
	}
	if entry.EntryType == FundEntryTypeAdjustment {
		if entry.Amount == 0 {
			return ErrFundEntryInvalid
		}
	} else if entry.Amount <= 0 {
		return ErrFundEntryInvalid
	}
	if entry.CreateTime <= 0 {
		entry.CreateTime = common.GetTimestamp()
	}
	return nil
}

func CreateFundEntry(entry *FundEntry) error {
	entry.Id = 0
	if err := validateFundEntry(entry); err != nil {
		return err
	}
	return DB.Create(entry).Error
}

func UpdateFundEntry(id int, entry *FundEntry) error {
	if err := validateFundEntry(entry); err != nil {
		return err
	}
	var existing FundEntry
	if err := DB.First(&existing, "id = ?", id).Error; err != nil {
		return err
	}
	existing.EntryType = entry.EntryType
	existing.Amount = entry.Amount
	existing.Note = entry.Note
	existing.CreateTime = entry.CreateTime
	return DB.Save(&existing).Error
}

func DeleteFundEntry(id int) error {
	result := DB.Delete(&FundEntry{}, "id = ?", id)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func ListFundEntries(entryType string, start, limit int) ([]FundEntry, int64, error) {
	query := DB.Model(&FundEntry{})
	if entryType != "" {
		query = query.Where("entry_type = ?", entryType)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]FundEntry, 0)
	if err := query.Order("id desc").Offset(start).Limit(limit).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

func SumFundEntriesByType() (map[string]float64, error) {
	type sumRow struct {
		EntryType string
		Total     float64
	}
	rows := make([]sumRow, 0)
	if err := DB.Model(&FundEntry{}).
		Select("entry_type, COALESCE(sum(amount), 0) as total").
		Group("entry_type").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	sums := make(map[string]float64, len(rows))
	for _, r := range rows {
		sums[r.EntryType] = r.Total
	}
	return sums, nil
}

type FundIncomeRow struct {
	PaymentProvider string  `json:"provider"`
	Money           float64 `json:"money"`
	Count           int64   `json:"count"`
}

func GetFundIncomeByProvider() ([]FundIncomeRow, error) {
	rows := make([]FundIncomeRow, 0)
	err := DB.Model(&TopUp{}).
		Select("payment_provider, COALESCE(sum(money), 0) as money, count(*) as count").
		Where("status = ?", common.TopUpStatusSuccess).
		Group("payment_provider").
		Scan(&rows).Error
	return rows, err
}

func sumFundCNYIncome(start, end int64) (float64, error) {
	var total float64
	tx := DB.Model(&TopUp{}).
		Select("COALESCE(sum(money), 0) as total").
		Where("status = ? AND payment_provider IN ?", common.TopUpStatusSuccess, fundCNYProviders)
	if start != 0 {
		tx = tx.Where("complete_time >= ?", start)
	}
	if end != 0 {
		tx = tx.Where("complete_time < ?", end)
	}
	err := tx.Scan(&total).Error
	return total, err
}

func SumUserRemainingQuota() (int64, error) {
	var total int64
	err := DB.Model(&User{}).
		Select("COALESCE(sum(quota), 0) as total").
		Where("status = ?", common.UserStatusEnabled).
		Scan(&total).Error
	return total, err
}

// sumLogQuotaByType 在日志库按类型与时间窗汇总 quota；日志可能在独立库，禁止与主库联表。
func sumLogQuotaByType(logType int, start, end int64) (int64, error) {
	tx := LOG_DB.Model(&Log{}).Select("COALESCE(sum(quota), 0) as quota").Where("type = ?", logType)
	if start != 0 {
		tx = tx.Where("created_at >= ?", start)
	}
	if end != 0 {
		tx = tx.Where("created_at < ?", end)
	}
	var total int64
	err := tx.Scan(&total).Error
	return total, err
}

// FundModelUsage 单模型在一个时间窗内的用量聚合。缓存读/写 token 记录在
// 日志 other JSON（cache_tokens / cache_creation_tokens），按方言提取。
type FundModelUsage struct {
	ModelName        string
	InputTokens      float64
	OutputTokens     float64
	CacheReadTokens  float64
	CacheWriteTokens float64
	ExprCost         float64
	ExprSettledCost  float64
	ExprCostCount    int64
	ConsumeCount     int64
	RefundCount      int64
	ConsumeQuota     int64
	RefundQuota      int64
}

// fundLogCacheExtract 返回从日志 other JSON 提取指定字段的方言 SUM 片段。
// other 列由服务端 common.Marshal 生成，始终为合法 JSON；MySQL/SQLite 用
// JSON 合法性函数防御，ClickHouse 的 JSONExtractInt 对非法值返回 0，
// PostgreSQL 用前缀预筛（畸形 JSON 会报错，但服务端数据不会出现）。
func fundLogCacheExtract(field string) string {
	switch {
	case common.UsingLogDatabase(common.DatabaseTypeClickHouse):
		return "SUM(JSONExtractFloat(other, '" + strings.ReplaceAll(field, ".", "', '") + "'))"
	case common.UsingLogDatabase(common.DatabaseTypeMySQL):
		return "COALESCE(SUM(CASE WHEN JSON_VALID(other) THEN JSON_EXTRACT(other, '$." + field + "')+0 ELSE 0 END), 0)"
	case common.UsingLogDatabase(common.DatabaseTypePostgreSQL):
		return "COALESCE(SUM(CASE WHEN other LIKE '{%' THEN (other::jsonb #>> '{" + strings.ReplaceAll(field, ".", ",") + "}')::double precision ELSE 0 END), 0)"
	default:
		return "COALESCE(SUM(CASE WHEN json_valid(other) THEN json_extract(other, '$." + field + "') ELSE 0 END), 0)"
	}
}

// sumLogUsageByModel 在日志库按模型聚合消费与退款日志的用量维度；
// 空模型名归入 ""。日志可能在独立库，禁止与主库联表。
func sumLogUsageByModel(start, end int64) (map[string]FundModelUsage, error) {
	selects := []string{
		"model_name",
		"COALESCE(SUM(CASE WHEN type = ? THEN prompt_tokens ELSE 0 END), 0) as prompt_tokens",
		"COALESCE(SUM(CASE WHEN type = ? THEN completion_tokens ELSE 0 END), 0) as completion_tokens",
		fundLogCacheExtract("cache_tokens") + " as cache_read_tokens",
		fundLogCacheExtract("cache_creation_tokens") + " as cache_write_tokens",
		"SUM(CASE WHEN type = ? THEN 1 ELSE 0 END) as consume_count",
		"SUM(CASE WHEN type = ? THEN 1 ELSE 0 END) as refund_count",
		"COALESCE(SUM(CASE WHEN type = ? THEN quota ELSE 0 END), 0) as consume_quota",
		"COALESCE(SUM(CASE WHEN type = ? THEN quota ELSE 0 END), 0) as refund_quota",
	}
	tx := LOG_DB.Model(&Log{}).Select(strings.Join(selects, ", "),
		LogTypeConsume, LogTypeConsume, LogTypeConsume, LogTypeRefund, LogTypeConsume, LogTypeRefund,
	)
	if start != 0 {
		tx = tx.Where("created_at >= ?", start)
	}
	if end != 0 {
		tx = tx.Where("created_at < ?", end)
	}
	type usageRow struct {
		ModelName        string  `json:"model_name"`
		PromptTokens     float64 `json:"prompt_tokens"`
		CompletionTokens float64 `json:"completion_tokens"`
		CacheReadTokens  float64 `json:"cache_read_tokens"`
		CacheWriteTokens float64 `json:"cache_write_tokens"`
		ConsumeCount     int64   `json:"consume_count"`
		RefundCount      int64   `json:"refund_count"`
		ConsumeQuota     int64   `json:"consume_quota"`
		RefundQuota      int64   `json:"refund_quota"`
	}
	rows := make([]usageRow, 0)
	if err := tx.Where("type IN ?", []int{LogTypeConsume, LogTypeRefund}).Group("model_name").Scan(&rows).Error; err != nil {
		return nil, err
	}
	byModel := make(map[string]FundModelUsage, len(rows))
	for _, row := range rows {
		byModel[row.ModelName] = FundModelUsage{
			ModelName:        row.ModelName,
			InputTokens:      row.PromptTokens,
			OutputTokens:     row.CompletionTokens,
			CacheReadTokens:  row.CacheReadTokens,
			CacheWriteTokens: row.CacheWriteTokens,
			ConsumeCount:     row.ConsumeCount,
			RefundCount:      row.RefundCount,
			ConsumeQuota:     row.ConsumeQuota,
			RefundQuota:      row.RefundQuota,
		}
	}
	type expressionCostRow struct {
		ModelName   string
		Cost        float64
		SettledCost float64
		Count       int64
	}
	var expressionRows []expressionCostRow
	expressionQuery := LOG_DB.Model(&Log{}).Where("type = ?", LogTypeConsume)
	if start != 0 {
		expressionQuery = expressionQuery.Where("created_at >= ?", start)
	}
	if end != 0 {
		expressionQuery = expressionQuery.Where("created_at < ?", end)
	}
	if err := expressionQuery.Select("model_name, " + fundLogCacheExtract("root_info.fund_cost_cny") + " as cost, " + fundLogCacheExtract("root_info.fund_cost_settled_cny") + " as settled_cost, " + fundLogCacheExtract("root_info.fund_cost_recorded") + " as count").Group("model_name").Scan(&expressionRows).Error; err != nil {
		return nil, err
	}
	for _, row := range expressionRows {
		u := byModel[row.ModelName]
		u.ExprCost, u.ExprCostCount, u.ExprSettledCost = row.Cost, row.Count, row.SettledCost
		byModel[row.ModelName] = u
	}
	return byModel, nil
}

// fundDefaultModelCostRow 全局默认口径的成本行：净消耗额度 × 全局单位成本。
// 未在模型成本表中显式设置的模型都走这一口径。
func fundDefaultModelCostRow(usage FundModelUsage, defaultUnitCost float64) FundModelCostRow {
	netQuota := usage.ConsumeQuota - usage.RefundQuota
	if netQuota < 0 {
		netQuota = 0
	}
	consumedUSD := float64(netQuota) / common.QuotaPerUnit
	return FundModelCostRow{
		ModelName:        usage.ModelName,
		PriceType:        FundModelPriceTypeDefault,
		InputTokens:      usage.InputTokens,
		OutputTokens:     usage.OutputTokens,
		CacheReadTokens:  usage.CacheReadTokens,
		CacheWriteTokens: usage.CacheWriteTokens,
		CallCount:        usage.ConsumeCount,
		ConsumedUSD:      math.Round(consumedUSD*1e4) / 1e4,
		CostPerUSD:       defaultUnitCost,
		Cost:             math.Round(consumedUSD*defaultUnitCost*100) / 100,
	}
}

// fundExplicitModelCostRow 显式设置的成本行：token 类按四维度单价
// （¥/1M tokens）× 对应 token 数折算，退款按该模型平均成本率比例抵扣；
// call 类按净次数 × 单次成本折算。
func fundExplicitModelCostRow(usage FundModelUsage, cost FundModelCost) FundModelCostRow {
	row := FundModelCostRow{
		ModelName:        usage.ModelName,
		PriceType:        cost.PriceType,
		InputTokens:      usage.InputTokens,
		OutputTokens:     usage.OutputTokens,
		CacheReadTokens:  usage.CacheReadTokens,
		CacheWriteTokens: usage.CacheWriteTokens,
		CallCount:        usage.ConsumeCount,
		InputCost:        cost.InputCost,
		OutputCost:       cost.OutputCost,
		CacheReadCost:    cost.CacheReadCost,
		CacheWriteCost:   cost.CacheWriteCost,
		CallCost:         cost.CallCost,
	}
	if cost.PriceType == FundModelPriceTypeExpr {
		row.Cost = max(usage.ExprCost-usage.ExprSettledCost, 0)
		row.UnpricedCalls = max(usage.ConsumeCount-usage.ExprCostCount, 0)
		row.ConsumedUSD = float64(max(usage.ConsumeQuota-usage.RefundQuota, 0)) / common.QuotaPerUnit
		if row.UnpricedCalls > 0 && usage.ConsumeCount > 0 {
			row.Cost += float64(usage.ConsumeQuota) / common.QuotaPerUnit * operation_setting.FundUnitCost() * float64(row.UnpricedCalls) / float64(usage.ConsumeCount)
		}
		if usage.ConsumeQuota > 0 && usage.RefundQuota > 0 {
			row.Cost *= 1 - math.Min(float64(usage.RefundQuota)/float64(usage.ConsumeQuota), 1)
		}
		row.Cost += usage.ExprSettledCost
		if row.ConsumedUSD > 0 {
			row.CostPerUSD = row.Cost / row.ConsumedUSD
		}
		return row
	}
	if cost.PriceType == FundModelPriceTypeRatio {
		base := 2 * cost.InputCost * cost.ExprUnitCost
		cost.OutputCost *= base
		cost.CacheReadCost *= base
		cost.CacheWriteCost *= base
		cost.InputCost = base
	}
	if cost.Multiplier != nil {
		cost.InputCost *= *cost.Multiplier
		cost.OutputCost *= *cost.Multiplier
		cost.CacheReadCost *= *cost.Multiplier
		cost.CacheWriteCost *= *cost.Multiplier
		cost.CallCost *= *cost.Multiplier
	}
	var totalCost float64
	if cost.PriceType == FundModelPriceTypeCall {
		netCalls := usage.ConsumeCount - usage.RefundCount
		if netCalls < 0 {
			netCalls = 0
		}
		totalCost = float64(netCalls) * cost.CallCost
	} else {
		grossCost := (usage.InputTokens*cost.InputCost +
			usage.OutputTokens*cost.OutputCost +
			usage.CacheReadTokens*cost.CacheReadCost +
			usage.CacheWriteTokens*cost.CacheWriteCost) / 1e6
		consumeUSD := float64(usage.ConsumeQuota) / common.QuotaPerUnit
		refundUSD := float64(usage.RefundQuota) / common.QuotaPerUnit
		totalCost = grossCost
		if refundUSD > 0 && consumeUSD > 0 {
			avgCostPerUSD := grossCost / consumeUSD
			totalCost -= math.Min(refundUSD, consumeUSD) * avgCostPerUSD
		}
		if totalCost < 0 {
			totalCost = 0
		}
	}
	netQuota := usage.ConsumeQuota - usage.RefundQuota
	if netQuota < 0 {
		netQuota = 0
	}
	row.ConsumedUSD = math.Round(float64(netQuota)/common.QuotaPerUnit*1e4) / 1e4
	if row.ConsumedUSD > 0 {
		row.CostPerUSD = math.Round(totalCost/row.ConsumedUSD*1e4) / 1e4
	}
	row.Cost = math.Round(totalCost*100) / 100
	return row
}

// fundModelCostRows 折算每个模型的消耗成本行：显式设置的模型用其单价，
// 其余用全局默认口径，并按成本降序排列。
func fundModelCostRows(usageByModel map[string]FundModelUsage, costs map[string]FundModelCost, defaultUnitCost float64) []FundModelCostRow {
	rows := make([]FundModelCostRow, 0, len(usageByModel))
	for _, usage := range usageByModel {
		if cost, ok := costs[usage.ModelName]; ok {
			rows = append(rows, fundExplicitModelCostRow(usage, cost))
		} else {
			rows = append(rows, fundDefaultModelCostRow(usage, defaultUnitCost))
		}
	}
	slices.SortFunc(rows, func(a, b FundModelCostRow) int {
		return cmp.Compare(b.Cost, a.Cost)
	})
	return rows
}

type FundIncomeSummary struct {
	Total      float64         `json:"total"`
	ByProvider []FundIncomeRow `json:"by_provider"`
}

type FundMonthlyRow struct {
	Month       string  `json:"month"`
	Income      float64 `json:"income"`
	ConsumedUSD float64 `json:"consumed_usd"`
	Cost        float64 `json:"cost"`
	Profit      float64 `json:"profit"`
}

// FundModelCost 单模型的成本单价快照，按计费维度分别设置：
// token 类模型为输入/输出/缓存读/缓存写四个单价（¥ / 1M tokens），
// call 类（按次计费）模型为单次成本（¥ / 次）。
// Source 为 upstream 表示由上游价格表换算生成，manual 表示站长手动设置；
// 不在表中的模型使用全局默认口径（按我方倍率 × 全局单位成本折算）。
// CostPerUSD 为 .26 的旧字段，保留数据库列但不再参与计算。
type FundModelCost struct {
	BillingExpr    string   `json:"billing_expr" gorm:"type:text"`
	ExprUnitCost   float64  `json:"expr_unit_cost" gorm:"not null;default:1"`
	Multiplier     *float64 `json:"multiplier"`
	UsageSchema    string   `json:"usage_schema" gorm:"type:text"`
	Id             int      `json:"id" gorm:"primaryKey"`
	ModelName      string   `json:"model_name" gorm:"type:varchar(255);uniqueIndex;not null"`
	PriceType      string   `json:"price_type" gorm:"type:varchar(10);not null;default:'token'"`
	InputCost      float64  `json:"input_cost" gorm:"not null;default:0"`
	OutputCost     float64  `json:"output_cost" gorm:"not null;default:0"`
	CacheReadCost  float64  `json:"cache_read_cost" gorm:"not null;default:0"`
	CacheWriteCost float64  `json:"cache_write_cost" gorm:"not null;default:0"`
	CallCost       float64  `json:"call_cost" gorm:"not null;default:0"`
	CostPerUSD     float64  `json:"cost_per_usd" gorm:"not null;default:0"`
	Source         string   `json:"source" gorm:"type:varchar(20);not null"`
	UpdateTime     int64    `json:"update_time" gorm:"bigint;not null"`
}

const (
	FundModelCostSourceManual   = "manual"
	FundModelCostSourceUpstream = "upstream"

	FundModelPriceTypeToken   = "token"
	FundModelPriceTypeRatio   = "ratio"
	FundModelPriceTypeExpr    = "expression"
	FundModelPriceTypeCall    = "call"
	FundModelPriceTypeDefault = "default"
)

var ErrFundModelCostInvalid = errors.New("Invalid model cost")

func validFundModelCostValue(value float64) bool {
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value >= 0 && value <= 1e7
}

func validateFundModelCost(cost *FundModelCost) error {
	if strings.TrimSpace(cost.ModelName) == "" || len(cost.ModelName) > 255 {
		return ErrFundModelCostInvalid
	}
	if cost.PriceType != FundModelPriceTypeToken && cost.PriceType != FundModelPriceTypeCall && cost.PriceType != FundModelPriceTypeExpr && cost.PriceType != FundModelPriceTypeRatio {
		return ErrFundModelCostInvalid
	}
	if cost.Multiplier != nil && !validFundModelCostValue(*cost.Multiplier) {
		return ErrFundModelCostInvalid
	}
	if cost.PriceType == FundModelPriceTypeExpr || cost.PriceType == FundModelPriceTypeRatio {
		if cost.ExprUnitCost <= 0 || !validFundModelCostValue(cost.ExprUnitCost) {
			return ErrFundModelCostInvalid
		}
	}
	if cost.PriceType == FundModelPriceTypeExpr {
		if cost.ExprUnitCost <= 0 || !validFundModelCostValue(cost.ExprUnitCost) {
			return ErrFundModelCostInvalid
		}
		var err error
		if cost.UsageSchema != "" {
			var schema map[string]jsplugin.UsageFieldSchema
			if err = common.Unmarshal([]byte(cost.UsageSchema), &schema); err != nil {
				return ErrFundModelCostInvalid
			}
			err = billing_setting.SmokeTestTaskExpr(cost.BillingExpr, schema)
		} else {
			err = billing_setting.SmokeTestExpr(cost.BillingExpr)
		}
		if err != nil {
			return err
		}
	}
	for _, value := range []float64{cost.InputCost, cost.OutputCost, cost.CacheReadCost, cost.CacheWriteCost, cost.CallCost, cost.CostPerUSD} {
		if !validFundModelCostValue(value) {
			return ErrFundModelCostInvalid
		}
	}
	if cost.Source != FundModelCostSourceManual && cost.Source != FundModelCostSourceUpstream {
		return ErrFundModelCostInvalid
	}
	return nil
}

// EvaluateFundExpressionCost evaluates procurement only; it never changes user charges.
func EvaluateFundExpressionCost(cost FundModelCost, tokens billingexpr.TokenParams, request billingexpr.RequestInput) (float64, error) {
	value, _, err := billingexpr.RunExprWithRequest(cost.BillingExpr, tokens, request)
	if err != nil {
		return 0, err
	}
	if cost.UsageSchema == "" {
		value /= 1e6
	}
	value *= cost.ExprUnitCost
	if cost.Multiplier != nil {
		value *= *cost.Multiplier
	}
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 1e12 {
		return 0, ErrFundModelCostInvalid
	}
	return value, nil
}

func GetAllFundModelCosts() ([]FundModelCost, error) {
	items := make([]FundModelCost, 0)
	if err := DB.Order("model_name asc").Find(&items).Error; err != nil {
		return nil, err
	}
	return items, nil
}

func CreateFundModelCost(cost *FundModelCost) error {
	cost.Id = 0
	cost.ModelName = strings.TrimSpace(cost.ModelName)
	if err := validateFundModelCost(cost); err != nil {
		return err
	}
	cost.UpdateTime = common.GetTimestamp()
	return DB.Create(cost).Error
}

func UpdateFundModelCost(id int, cost *FundModelCost) error {
	cost.ModelName = strings.TrimSpace(cost.ModelName)
	// 更新路径由服务端决定来源，调用方传入的 Source 不生效。
	cost.Source = FundModelCostSourceManual
	if err := validateFundModelCost(cost); err != nil {
		return err
	}
	var existing FundModelCost
	if err := DB.First(&existing, "id = ?", id).Error; err != nil {
		return err
	}
	existing.BillingExpr = cost.BillingExpr
	existing.ExprUnitCost = cost.ExprUnitCost
	existing.Multiplier = cost.Multiplier
	existing.UsageSchema = cost.UsageSchema
	existing.PriceType = cost.PriceType
	existing.InputCost = cost.InputCost
	existing.OutputCost = cost.OutputCost
	existing.CacheReadCost = cost.CacheReadCost
	existing.CacheWriteCost = cost.CacheWriteCost
	existing.CallCost = cost.CallCost
	existing.Source = FundModelCostSourceManual
	existing.UpdateTime = common.GetTimestamp()
	return DB.Save(&existing).Error
}

func DeleteFundModelCost(id int) error {
	result := DB.Delete(&FundModelCost{}, "id = ?", id)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

// DeleteFundModelCosts validates the entire selection before a single delete.
func DeleteFundModelCosts(ids []int) (int64, error) {
	if len(ids) == 0 || len(ids) > 1000 {
		return 0, ErrFundModelCostInvalid
	}
	for _, id := range ids {
		if id <= 0 {
			return 0, ErrFundModelCostInvalid
		}
	}
	result := DB.Delete(&FundModelCost{}, "id IN ?", ids)
	return result.RowsAffected, result.Error
}

// FundUpstreamRatioData 是倍率同步（/api/ratio_sync/fetch）返回的单个上游
// 数据切片：Data 内含 model_ratio / model_price 等 map 字段。
type FundUpstreamRatioData struct {
	Name string         `json:"name"`
	Data map[string]any `json:"data"`
}

// fundMapField 取上游 data 中的 string->float64 map 字段。
func fundMapField(data map[string]any, field string) map[string]float64 {
	raw, ok := data[field].(map[string]any)
	if !ok {
		return nil
	}
	values := make(map[string]float64, len(raw))
	for name, value := range raw {
		switch typed := value.(type) {
		case float64:
			values[name] = typed
		case float32:
			values[name] = float64(typed)
		case int:
			values[name] = float64(typed)
		case int64:
			values[name] = float64(typed)
		}
	}
	return values
}

// fundSettingModelMappings 读取持久化的本地->上游映射设置。
func fundSettingModelMappings() map[string]string {
	mappings := make(map[string]string)
	_ = common.Unmarshal([]byte(operation_setting.FundUpstreamModelMappings), &mappings)
	return mappings
}

// DeriveFundModelCostsFromUpstream 用上游价格表换算每模型的分维度成本单价。
// 映射取自持久化的站点设置（FundUpstreamModelMappings）。
func DeriveFundModelCostsFromUpstream(upstreams []FundUpstreamRatioData, keepManual bool, onlyModels map[string]struct{}) (int, int, error) {
	return deriveFundModelCostsFromUpstream(ApplyFundUpstreamModelMappings(upstreams, fundSettingModelMappings()), keepManual, onlyModels)
}

// DeriveFundModelCostsFromUpstreamWithMappings 与 DeriveFundModelCostsFromUpstream
// 相同，但使用调用方提供的临时映射（本地模型名 -> 上游价格名）而不读取设置，
// 用于确认弹窗内的行内映射；不落库映射本身。
func DeriveFundModelCostsFromUpstreamWithMappings(upstreams []FundUpstreamRatioData, keepManual bool, onlyModels map[string]struct{}, mappings map[string]string) (int, int, error) {
	return deriveFundModelCostsFromUpstream(ApplyFundUpstreamModelMappings(upstreams, mappings), keepManual, onlyModels)
}

// PreviewFundModelCostsFromUpstream 只换算不落库，返回将被写入的成本行，
// 供前端在确认弹窗中让站长勾选要导入的模型。映射取自持久化的站点设置。
func PreviewFundModelCostsFromUpstream(upstreams []FundUpstreamRatioData) ([]FundModelCost, error) {
	return buildFundModelCostsFromUpstream(ApplyFundUpstreamModelMappings(upstreams, fundSettingModelMappings()))
}

// PreviewFundModelCostsFromUpstreamWithMappings 与 PreviewFundModelCostsFromUpstream
// 相同，但使用调用方提供的临时映射而不读取设置；不落库映射本身。
func PreviewFundModelCostsFromUpstreamWithMappings(upstreams []FundUpstreamRatioData, mappings map[string]string) ([]FundModelCost, error) {
	return buildFundModelCostsFromUpstream(ApplyFundUpstreamModelMappings(upstreams, mappings))
}

// ApplyFundUpstreamModelMappings renames upstream pricing model keys to local billing names.
// The mapping is local model name -> upstream model name; one upstream name may feed
// multiple local names, and an upstream name without any mapping keeps its original name.
func ApplyFundUpstreamModelMappings(upstreams []FundUpstreamRatioData, mappings map[string]string) []FundUpstreamRatioData {
	if len(mappings) == 0 {
		return upstreams
	}
	localsByUpstream := make(map[string][]string, len(mappings))
	explicitLocals := make(map[string]struct{}, len(mappings))
	for local, upstream := range mappings {
		local = strings.TrimSpace(local)
		upstream = strings.TrimSpace(upstream)
		if local == "" || upstream == "" {
			continue
		}
		explicitLocals[local] = struct{}{}
		localsByUpstream[upstream] = append(localsByUpstream[upstream], local)
	}
	for upstream := range localsByUpstream {
		slices.Sort(localsByUpstream[upstream])
	}
	result := make([]FundUpstreamRatioData, len(upstreams))
	for i, upstream := range upstreams {
		data := make(map[string]any, len(upstream.Data))
		for key, value := range upstream.Data {
			data[key] = value
		}
		for upstream := range localsByUpstream {
			slices.Sort(localsByUpstream[upstream])
		}
		for _, field := range []string{"model_ratio", "completion_ratio", "cache_ratio", "create_cache_ratio", "model_price", "billing_mode", "billing_expr", "billing_usage_schema"} {
			source, ok := upstream.Data[field].(map[string]any)
			if !ok {
				continue
			}
			target := make(map[string]any, len(source))
			// 按模型名升序遍历，保证两个上游名映射到同一本地名时结果确定
			//（字典序靠前的上游名优先）。
			names := make([]string, 0, len(source))
			for modelName := range source {
				names = append(names, modelName)
			}
			slices.Sort(names)
			for _, modelName := range names {
				value := source[modelName]
				if _, explicit := explicitLocals[modelName]; explicit {
					continue
				}
				locals, mapped := localsByUpstream[modelName]
				if !mapped {
					target[modelName] = value
					continue
				}
				for _, localName := range locals {
					target[localName] = value
				}
			}
			data[field] = target
		}
		result[i] = FundUpstreamRatioData{Name: upstream.Name, Data: data}
	}
	return result
}

func buildFundModelCostsFromUpstream(upstreams []FundUpstreamRatioData) ([]FundModelCost, error) {
	costs, err := deriveFundCostRowsFromUpstream(upstreams)
	if err != nil {
		return nil, err
	}
	slices.SortFunc(costs, func(a, b FundModelCost) int {
		return cmp.Compare(a.ModelName, b.ModelName)
	})
	return costs, nil
}

// deriveFundCostRowsFromUpstream 只换算上游价格，不落库、不筛选模型。
// costs 去重（首个上游优先）但未排序。
func deriveFundCostRowsFromUpstream(upstreams []FundUpstreamRatioData) ([]FundModelCost, error) {
	conversions := make(map[string]operation_setting.FundUpstreamConversion)
	if err := common.Unmarshal([]byte(operation_setting.FundUpstreamConversions), &conversions); err != nil {
		return nil, errors.New("Invalid upstream currency conversion")
	}
	defaultRate := operation_setting.FundUnitCost()

	round4 := func(value float64) float64 {
		rounded := math.Round(value*10000) / 10000
		if value > 0 && rounded == 0 {
			return value
		}
		return rounded
	}
	costs := make([]FundModelCost, 0)
	seen := make(map[string]struct{})
	now := common.GetTimestamp()
	addCost := func(cost FundModelCost) error {
		if _, ok := seen[cost.ModelName]; ok {
			return nil
		}
		if err := validateFundModelCost(&cost); err != nil {
			return err
		}
		seen[cost.ModelName] = struct{}{}
		costs = append(costs, cost)
		return nil
	}
	for _, upstream := range upstreams {
		if upstream.Data == nil {
			continue
		}
		rate := defaultRate
		if conversion, ok := conversions[upstream.Name]; ok {
			var err error
			rate, err = conversion.CNYPerCredit()
			if err != nil {
				return nil, err
			}
		}
		if rate <= 0 || math.IsNaN(rate) || math.IsInf(rate, 0) {
			return nil, errors.New("Configure a positive upstream conversion or default purchase price before syncing costs")
		}
		exprUpMap, _ := upstream.Data["billing_expr"].(map[string]any)
		modeUpMap, _ := upstream.Data["billing_mode"].(map[string]any)
		for modelName, raw := range exprUpMap {
			if modeUpMap[modelName] != "tiered_expr" {
				continue
			}
			expression, ok := raw.(string)
			if !ok || strings.TrimSpace(expression) == "" {
				return nil, ErrFundModelCostInvalid
			}
			schemaJSON := ""
			if schemas, ok := upstream.Data["billing_usage_schema"].(map[string]any); ok && schemas[modelName] != nil {
				encoded, err := common.Marshal(schemas[modelName])
				if err != nil {
					return nil, err
				}
				schemaJSON = string(encoded)
			}
			if err := addCost(FundModelCost{ModelName: modelName, PriceType: FundModelPriceTypeExpr,
				BillingExpr: expression, ExprUnitCost: rate, UsageSchema: schemaJSON, Source: FundModelCostSourceUpstream, UpdateTime: now}); err != nil {
				return nil, err
			}
		}
		ratioUpMap := fundMapField(upstream.Data, "model_ratio")
		completionUpMap := fundMapField(upstream.Data, "completion_ratio")
		cacheUpMap := fundMapField(upstream.Data, "cache_ratio")
		createCacheUpMap := fundMapField(upstream.Data, "create_cache_ratio")
		priceUpMap := fundMapField(upstream.Data, "model_price")
		for modelName, ratioUp := range ratioUpMap {
			if modeUpMap[modelName] == "tiered_expr" {
				continue
			}
			if ratioUp < 0 {
				continue
			}
			completionUp := 1.0
			if value, ok := completionUpMap[modelName]; ok && value >= 0 {
				completionUp = value
			} else {
				completionUp = ratio_setting.GetCompletionRatio(modelName)
			}
			cacheUp, _ := cacheUpMap[modelName]
			if _, ok := cacheUpMap[modelName]; !ok || cacheUp < 0 {
				cacheUp, _ = ratio_setting.GetCacheRatio(modelName)
			}
			createCacheUp, _ := createCacheUpMap[modelName]
			if _, ok := createCacheUpMap[modelName]; !ok || createCacheUp < 0 {
				createCacheUp, _ = ratio_setting.GetCreateCacheRatio(modelName)
			}
			input := round4(2 * ratioUp * rate)
			if err := addCost(FundModelCost{
				ModelName:      modelName,
				PriceType:      FundModelPriceTypeToken,
				InputCost:      input,
				OutputCost:     round4(input * completionUp),
				CacheReadCost:  round4(input * cacheUp),
				CacheWriteCost: round4(input * createCacheUp),
				Source:         FundModelCostSourceUpstream,
				UpdateTime:     now,
			}); err != nil {
				return nil, err
			}
		}
		for modelName, priceUp := range priceUpMap {
			if modeUpMap[modelName] == "tiered_expr" {
				continue
			}
			if priceUp < 0 {
				continue
			}
			if err := addCost(FundModelCost{
				ModelName:  modelName,
				PriceType:  FundModelPriceTypeCall,
				CallCost:   round4(priceUp * rate),
				Source:     FundModelCostSourceUpstream,
				UpdateTime: now,
			}); err != nil {
				return nil, err
			}
		}
	}
	if len(costs) == 0 {
		return nil, ErrFundModelCostInvalid
	}
	return costs, nil
}

func deriveFundModelCostsFromUpstream(upstreams []FundUpstreamRatioData, keepManual bool, onlyModels map[string]struct{}) (int, int, error) {
	if len(upstreams) == 0 {
		return 0, 0, ErrFundModelCostInvalid
	}
	costs, err := deriveFundCostRowsFromUpstream(upstreams)
	if err != nil {
		return 0, 0, err
	}
	if onlyModels != nil {
		filtered := make([]FundModelCost, 0, len(onlyModels))
		for _, cost := range costs {
			if _, ok := onlyModels[cost.ModelName]; ok {
				filtered = append(filtered, cost)
			}
		}
		costs = filtered
		if len(costs) == 0 {
			// 确认式导入：勾选列表为空只是没有匹配模型，不是错误。
			return 0, 0, nil
		}
	}
	slices.SortFunc(costs, func(a, b FundModelCost) int {
		return cmp.Compare(a.ModelName, b.ModelName)
	})

	updated, keptManual := 0, 0
	err = DB.Transaction(func(tx *gorm.DB) error {
		var items []FundModelCost
		if err := tx.Find(&items).Error; err != nil {
			return err
		}
		existing := make(map[string]FundModelCost, len(items))
		for _, item := range items {
			existing[item.ModelName] = item
		}
		for _, cost := range costs {
			if previous, ok := existing[cost.ModelName]; ok && previous.Source == FundModelCostSourceManual && keepManual {
				keptManual++
				continue
			}
			if previous, ok := existing[cost.ModelName]; ok {
				if err := tx.Model(&FundModelCost{}).Where("id = ?", previous.Id).Updates(map[string]any{
					"price_type": cost.PriceType, "input_cost": cost.InputCost,
					"output_cost": cost.OutputCost, "cache_read_cost": cost.CacheReadCost,
					"cache_write_cost": cost.CacheWriteCost, "call_cost": cost.CallCost,
					"billing_expr": cost.BillingExpr, "expr_unit_cost": cost.ExprUnitCost,
					"multiplier": cost.Multiplier, "usage_schema": cost.UsageSchema,
					"source": cost.Source, "update_time": cost.UpdateTime,
				}).Error; err != nil {
					return err
				}
			} else if err := tx.Create(&cost).Error; err != nil {
				return err
			}
			updated++
		}
		return nil
	})
	if err != nil {
		return 0, 0, err
	}
	return updated, keptManual, nil
}

type FundModelCostRow struct {
	UnpricedCalls    int64   `json:"unpriced_calls,omitempty"`
	ModelName        string  `json:"model_name"`
	PriceType        string  `json:"price_type"`
	InputTokens      float64 `json:"input_tokens"`
	OutputTokens     float64 `json:"output_tokens"`
	CacheReadTokens  float64 `json:"cache_read_tokens"`
	CacheWriteTokens float64 `json:"cache_write_tokens"`
	CallCount        int64   `json:"call_count"`
	InputCost        float64 `json:"input_cost"`
	OutputCost       float64 `json:"output_cost"`
	CacheReadCost    float64 `json:"cache_read_cost"`
	CacheWriteCost   float64 `json:"cache_write_cost"`
	CallCost         float64 `json:"call_cost"`
	ConsumedUSD      float64 `json:"consumed_usd"`
	CostPerUSD       float64 `json:"cost_per_usd"`
	Cost             float64 `json:"cost"`
}

type FundSummary struct {
	Income            FundIncomeSummary  `json:"income"`
	ConsumedUSD       float64            `json:"consumed_usd"`
	RefundedUSD       float64            `json:"refunded_usd"`
	NetConsumedUSD    float64            `json:"net_consumed_usd"`
	CostMode          string             `json:"cost_mode"`
	CostUnitPrice     float64            `json:"cost_unit_price"`
	CostRatio         float64            `json:"cost_ratio"`
	CostTotal         float64            `json:"cost_total"`
	CostByModel       []FundModelCostRow `json:"cost_by_model"`
	RealizedProfit    float64            `json:"realized_profit"`
	UserRemainingUSD  float64            `json:"user_remaining_usd"`
	FutureCost        float64            `json:"future_cost"`
	ExtraIncome       float64            `json:"extra_income"`
	Withdrawn         float64            `json:"withdrawn"`
	UpstreamSpent     float64            `json:"upstream_spent"`
	Adjustment        float64            `json:"adjustment"`
	BookBalance       float64            `json:"book_balance"`
	AvailableProfit   float64            `json:"available_profit"`
	ReservedPrincipal float64            `json:"reserved_principal"`
	Monthly           []FundMonthlyRow   `json:"monthly"`
}

func roundFundAmount(v float64) float64 {
	return math.Round(v*100) / 100
}

// fundMonthSpan 单个自然月的聚合区间 [start, end)。
type fundMonthSpan struct {
	label string
	start int64
	end   int64
}

// fundMonthSpans 返回包含当前月在内的最近 count 个自然月区间（按服务器本地时区，升序）。
func fundMonthSpans(count int) []fundMonthSpan {
	now := time.Now()
	year, month, _ := now.Date()
	firstOfCurrentMonth := time.Date(year, month, 1, 0, 0, 0, 0, now.Location())
	spans := make([]fundMonthSpan, 0, count)
	for i := count - 1; i >= 0; i-- {
		monthStart := firstOfCurrentMonth.AddDate(0, -i, 0)
		spans = append(spans, fundMonthSpan{
			label: monthStart.Format("2006-01"),
			start: monthStart.Unix(),
			end:   monthStart.AddDate(0, 1, 0).Unix(),
		})
	}
	return spans
}

func GetFundSummary() (*FundSummary, error) {
	return getFundSummary(0, 0)
}

// FundProfitRange 指定时间窗内的利润快照。空窗口返回全量累计值。
// AvailableProfit 始终按累计口径计算（提现与预留本金不按窗口截断）；
// RealizedProfit 在窗口内为窗口期利润。
type FundProfitRange struct {
	Start           int64   `json:"start"`
	End             int64   `json:"end"`
	Income          float64 `json:"income"`
	ExtraIncome     float64 `json:"extra_income"`
	CostTotal       float64 `json:"cost_total"`
	RealizedProfit  float64 `json:"realized_profit"`
	AvailableProfit float64 `json:"available_profit"`
}

func GetFundProfitRange(start, end int64) (*FundProfitRange, error) {
	summary, err := getFundSummary(start, end)
	if err != nil {
		return nil, err
	}
	return &FundProfitRange{
		Start: start, End: end,
		Income: summary.Income.Total, ExtraIncome: summary.ExtraIncome,
		CostTotal: summary.CostTotal, RealizedProfit: summary.RealizedProfit,
		AvailableProfit: summary.AvailableProfit,
	}, nil
}

func getFundSummary(start, end int64) (*FundSummary, error) {
	summary := &FundSummary{Monthly: make([]FundMonthlyRow, 0)}

	incomeRows, err := GetFundIncomeByProvider()
	if err != nil {
		return nil, err
	}
	summary.Income.ByProvider = incomeRows
	for _, row := range incomeRows {
		for _, provider := range fundCNYProviders {
			if row.PaymentProvider == provider {
				summary.Income.Total += row.Money
				break
			}
		}
	}
	// 时间窗模式只用于利润快照：窗口内收入按 complete_time 过滤。
	if start != 0 || end != 0 {
		summary.Income.Total, err = sumFundCNYIncome(start, end)
		if err != nil {
			return nil, err
		}
	}

	consumeQuota, err := sumLogQuotaByType(LogTypeConsume, start, end)
	if err != nil {
		return nil, err
	}
	refundQuota, err := sumLogQuotaByType(LogTypeRefund, start, end)
	if err != nil {
		return nil, err
	}
	summary.ConsumedUSD = float64(consumeQuota) / common.QuotaPerUnit
	summary.RefundedUSD = float64(refundQuota) / common.QuotaPerUnit
	summary.NetConsumedUSD = summary.ConsumedUSD - summary.RefundedUSD
	if summary.NetConsumedUSD < 0 {
		summary.NetConsumedUSD = 0
	}

	summary.CostMode = operation_setting.FundCostMode
	summary.CostUnitPrice = operation_setting.FundUnitCost()
	summary.CostRatio = operation_setting.FundCostRatio

	// 消耗成本按模型折算：显式设置的模型按输入/输出/缓存维度单价计算，
	// 其余用全局默认口径。
	costSet := make(map[string]FundModelCost)
	{
		items, err := GetAllFundModelCosts()
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			costSet[item.ModelName] = item
		}
	}
	usageByModel, err := sumLogUsageByModel(start, end)
	if err != nil {
		return nil, err
	}
	summary.CostByModel = fundModelCostRows(usageByModel, costSet, summary.CostUnitPrice)
	summary.CostTotal = 0
	for _, row := range summary.CostByModel {
		summary.CostTotal += row.Cost
	}
	summary.CostTotal = roundFundAmount(summary.CostTotal)

	remainQuota, err := SumUserRemainingQuota()
	if err != nil {
		return nil, err
	}
	summary.UserRemainingUSD = float64(remainQuota) / common.QuotaPerUnit
	summary.FutureCost = summary.UserRemainingUSD * summary.CostUnitPrice

	entrySums, err := SumFundEntriesByType()
	if err != nil {
		return nil, err
	}
	summary.ExtraIncome = entrySums[FundEntryTypeIncomeExtra]
	summary.Withdrawn = entrySums[FundEntryTypeProfitWithdraw]
	summary.UpstreamSpent = entrySums[FundEntryTypeUpstreamRecharge]
	summary.Adjustment = entrySums[FundEntryTypeAdjustment]

	// 已实现收益 = 收入（含补录）− 已发生成本
	summary.RealizedProfit = summary.Income.Total + summary.ExtraIncome - summary.CostTotal
	// 可再抽利润：保守预留未来成本 R（用户未消耗额度按成本价折算）
	summary.AvailableProfit = summary.RealizedProfit - summary.Withdrawn - summary.FutureCost
	// 账面余额 = 现金流视角的小号余额（与实际余额对账）
	summary.BookBalance = summary.Income.Total + summary.ExtraIncome - summary.Withdrawn - summary.UpstreamSpent + summary.Adjustment
	// 应留本金 = 账面余额 − 可再抽利润 = (C − U) + R + A
	summary.ReservedPrincipal = summary.BookBalance - summary.AvailableProfit

	spans := fundMonthSpans(12)
	if start != 0 || end != 0 {
		// 时间窗模式不重算月度趋势。
		spans = nil
	}
	for _, span := range spans {
		income, err := sumFundCNYIncome(span.start, span.end)
		if err != nil {
			return nil, err
		}
		monthUsage, err := sumLogUsageByModel(span.start, span.end)
		if err != nil {
			return nil, err
		}
		rows := fundModelCostRows(monthUsage, costSet, summary.CostUnitPrice)
		netConsumedUSD := 0.0
		cost := 0.0
		for _, row := range rows {
			netConsumedUSD += row.ConsumedUSD
			cost += row.Cost
		}
		summary.Monthly = append(summary.Monthly, FundMonthlyRow{
			Month:       span.label,
			Income:      roundFundAmount(income),
			ConsumedUSD: roundFundAmount(netConsumedUSD),
			Cost:        roundFundAmount(cost),
			Profit:      roundFundAmount(income - cost),
		})
	}

	summary.Income.Total = roundFundAmount(summary.Income.Total)
	summary.CostTotal = roundFundAmount(summary.CostTotal)
	summary.RealizedProfit = roundFundAmount(summary.RealizedProfit)
	summary.FutureCost = roundFundAmount(summary.FutureCost)
	summary.AvailableProfit = roundFundAmount(summary.AvailableProfit)
	summary.BookBalance = roundFundAmount(summary.BookBalance)
	summary.ReservedPrincipal = roundFundAmount(summary.ReservedPrincipal)
	for i := range summary.Monthly {
		summary.Monthly[i].Income = roundFundAmount(summary.Monthly[i].Income)
		summary.Monthly[i].ConsumedUSD = roundFundAmount(summary.Monthly[i].ConsumedUSD)
		summary.Monthly[i].Cost = roundFundAmount(summary.Monthly[i].Cost)
		summary.Monthly[i].Profit = roundFundAmount(summary.Monthly[i].Profit)
	}
	return summary, nil
}
