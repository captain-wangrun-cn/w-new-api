package model

import (
	"fmt"
	"math"
	"net"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/pkg/billingexpr"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/glebarez/sqlite"
	mysqlconfig "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/schema"
)

func fundFixture(t *testing.T) {
	t.Helper()
	require.NoError(t, DB.AutoMigrate(&FundEntry{}, &TopUp{}, &User{}))
	require.NoError(t, LOG_DB.AutoMigrate(&Log{}))
	require.NoError(t, DB.AutoMigrate(&FundModelCost{}))
	for _, value := range []any{&FundEntry{}, &FundModelCost{}, &TopUp{}, &Log{}} {
		require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(value).Error)
	}
	require.NoError(t, LOG_DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&Log{}).Error)
	require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(&User{}).Error)
	t.Cleanup(func() {
		for _, value := range []any{&FundEntry{}, &FundModelCost{}, &TopUp{}, &Log{}, &User{}} {
			require.NoError(t, DB.Session(&gorm.Session{AllowGlobalUpdate: true}).Unscoped().Delete(value).Error)
		}
	})
	previousConversion := operation_setting.FundUpstreamConversions
	operation_setting.FundUpstreamConversions = "{}"
	t.Cleanup(func() { operation_setting.FundUpstreamConversions = previousConversion })
	previousMode, previousUnitPrice, previousRatio, previousPrice := operation_setting.FundCostMode, operation_setting.FundCostUnitPrice, operation_setting.FundCostRatio, operation_setting.Price
	t.Cleanup(func() {
		operation_setting.FundCostMode = previousMode
		operation_setting.FundCostUnitPrice = previousUnitPrice
		operation_setting.FundCostRatio = previousRatio
		operation_setting.Price = previousPrice
	})
	previousRatioJSON, previousPriceJSON := ratio_setting.ModelRatio2JSONString(), ratio_setting.ModelPrice2JSONString()
	t.Cleanup(func() {
		require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(previousRatioJSON))
		require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(previousPriceJSON))
	})
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString("{}"))
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString("{}"))
}

func TestFundUpstreamModelMappings(t *testing.T) {
	upstreams := []FundUpstreamRatioData{{Name: "up", Data: map[string]any{
		"model_ratio":          map[string]any{"remote-gpt": 2.0, "unmapped": 1.0},
		"completion_ratio":     map[string]any{"remote-gpt": 3.0},
		"cache_ratio":          map[string]any{"remote-gpt": 0.5},
		"create_cache_ratio":   map[string]any{"remote-gpt": 0.25},
		"model_price":          map[string]any{"remote-call": 4.0},
		"billing_mode":         map[string]any{"remote-expr": "tiered_expr"},
		"billing_expr":         map[string]any{"remote-expr": `tier("base", p * 2)`},
		"billing_usage_schema": map[string]any{"remote-expr": map[string]any{"prompt_tokens": "prompt_tokens"}},
	}}}
	mapped := ApplyFundUpstreamModelMappings(upstreams, map[string]string{
		"local-gpt": "remote-gpt", "local-call": "remote-call", "local-expr": "remote-expr",
	})
	require.Len(t, mapped, 1)
	assert.Equal(t, 2.0, mapped[0].Data["model_ratio"].(map[string]any)["local-gpt"])
	assert.Equal(t, 3.0, mapped[0].Data["completion_ratio"].(map[string]any)["local-gpt"])
	assert.Equal(t, 0.5, mapped[0].Data["cache_ratio"].(map[string]any)["local-gpt"])
	assert.Equal(t, 0.25, mapped[0].Data["create_cache_ratio"].(map[string]any)["local-gpt"])
	assert.Equal(t, 4.0, mapped[0].Data["model_price"].(map[string]any)["local-call"])
	assert.Equal(t, "tiered_expr", mapped[0].Data["billing_mode"].(map[string]any)["local-expr"])
	assert.Equal(t, `tier("base", p * 2)`, mapped[0].Data["billing_expr"].(map[string]any)["local-expr"])
	assert.NotContains(t, mapped[0].Data["billing_expr"].(map[string]any), "remote-expr")
	assert.Equal(t, 1.0, mapped[0].Data["model_ratio"].(map[string]any)["unmapped"])
	assert.Equal(t, 2.0, upstreams[0].Data["model_ratio"].(map[string]any)["remote-gpt"], "does not mutate input")
}

func TestFundUpstreamModelMappingsFanout(t *testing.T) {
	upstreams := []FundUpstreamRatioData{{Name: "up", Data: map[string]any{
		"model_ratio":          map[string]any{"remote-gpt": 2.0, "remote-plain": 1.5},
		"completion_ratio":     map[string]any{"remote-gpt": 3.0},
		"cache_ratio":          map[string]any{"remote-gpt": 0.5},
		"create_cache_ratio":   map[string]any{"remote-gpt": 0.25},
		"model_price":          map[string]any{"remote-gpt": 4.0},
		"billing_mode":         map[string]any{"remote-gpt": "tiered_expr"},
		"billing_expr":         map[string]any{"remote-gpt": `tier("base", p * 2)`},
		"billing_usage_schema": map[string]any{"remote-gpt": map[string]any{"prompt_tokens": "prompt_tokens"}},
	}}}
	mapped := ApplyFundUpstreamModelMappings(upstreams, map[string]string{
		"local-a": "remote-gpt", "local-b": "remote-gpt",
	})
	require.Len(t, mapped, 1)
	for _, field := range []string{"model_ratio", "completion_ratio", "cache_ratio", "create_cache_ratio", "model_price", "billing_mode", "billing_expr", "billing_usage_schema"} {
		fieldMap := mapped[0].Data[field].(map[string]any)
		assert.Contains(t, fieldMap, "local-a", "fanout feeds %s", field)
		assert.Contains(t, fieldMap, "local-b", "fanout feeds %s", field)
		assert.NotContains(t, fieldMap, "remote-gpt", "%s drops the mapped upstream name", field)
	}
	assert.Equal(t, 1.5, mapped[0].Data["model_ratio"].(map[string]any)["remote-plain"], "unmapped upstream name keeps its original name")
}

func TestFundModelCostPreviewWithMappingsOverridesSettings(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostUnitPrice = 2
	previousMappings := operation_setting.FundUpstreamModelMappings
	operation_setting.FundUpstreamModelMappings = `{"setting-local": "alpha"}`
	t.Cleanup(func() { operation_setting.FundUpstreamModelMappings = previousMappings })

	data := []FundUpstreamRatioData{{Name: "newapi", Data: map[string]any{
		"model_ratio":      map[string]any{"alpha": 1.0, "beta": 2.0},
		"completion_ratio": map[string]any{"alpha": 2.0, "beta": 2.0},
	}}}
	preview, err := PreviewFundModelCostsFromUpstreamWithMappings(data, map[string]string{"inline-local": "beta"})
	require.NoError(t, err)
	require.Len(t, preview, 2, "unmapped upstream names keep their original names")
	assert.Equal(t, "alpha", preview[0].ModelName, "unmapped upstream name keeps its original name")
	assert.Equal(t, "inline-local", preview[1].ModelName)
	assert.Equal(t, 16.0, preview[1].OutputCost, "inline mapping feeds all pricing fields")
	assert.Equal(t, `{"setting-local": "alpha"}`, operation_setting.FundUpstreamModelMappings, "override must not mutate the persisted mapping")
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Empty(t, items, "preview must not write")
}

func TestFundModelCostDeriveWithMappingsOverridesSettings(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostUnitPrice = 2
	previousMappings := operation_setting.FundUpstreamModelMappings
	operation_setting.FundUpstreamModelMappings = `{"setting-local": "alpha"}`
	t.Cleanup(func() { operation_setting.FundUpstreamModelMappings = previousMappings })

	data := []FundUpstreamRatioData{{Name: "newapi", Data: map[string]any{
		"model_ratio":      map[string]any{"alpha": 1.0, "beta": 2.0},
		"completion_ratio": map[string]any{"alpha": 2.0, "beta": 2.0},
		// An exact-name upstream price must not override or mix into an explicit mapping.
		"billing_mode": map[string]any{"inline-local": "tiered_expr"},
		"billing_expr": map[string]any{"inline-local": `tier("base", p * 99)`},
	}}}
	updated, kept, err := DeriveFundModelCostsFromUpstreamWithMappings(data, false, nil, map[string]string{"inline-local": "beta"})
	require.NoError(t, err)
	assert.Equal(t, 2, updated, "unmapped upstream names keep their original names")
	assert.Zero(t, kept)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, items, 2)
	assert.Equal(t, "alpha", items[0].ModelName)
	assert.Equal(t, "inline-local", items[1].ModelName)
	assert.Equal(t, "token", items[1].PriceType)
	assert.Empty(t, items[1].BillingExpr)
	assert.Equal(t, 16.0, items[1].OutputCost, "inline mapping feeds all pricing fields")
	assert.Equal(t, `{"setting-local": "alpha"}`, operation_setting.FundUpstreamModelMappings, "override must not mutate the persisted mapping")
}

func TestFundModelCostExpressionSync(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostUnitPrice = 2
	expression := `len <= 1000 ? tier("short", p * 1 + c * 4 + cr * 0) : tier("long", p * 2 + c * 8)`
	updated, _, err := DeriveFundModelCostsFromUpstream([]FundUpstreamRatioData{{Name: "newapi", Data: map[string]any{
		"billing_mode":     map[string]any{"expr-model": "tiered_expr"},
		"billing_expr":     map[string]any{"expr-model": expression},
		"model_ratio":      map[string]any{"zero-output": 1.0},
		"completion_ratio": map[string]any{"zero-output": 0.0},
	}}}, false, nil)
	require.NoError(t, err)
	assert.Equal(t, 2, updated)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, items, 2)
	assert.Equal(t, FundModelPriceTypeExpr, items[0].PriceType)
	assert.Equal(t, expression, items[0].BillingExpr)
	assert.Equal(t, 2.0, items[0].ExprUnitCost)
	assert.Zero(t, items[1].OutputCost, "explicit zero output must not use a local fallback")
	amount, err := EvaluateFundExpressionCost(items[0], billingexpr.TokenParams{P: 500, C: 100, Len: 500}, billingexpr.RequestInput{})
	require.NoError(t, err)
	assert.InDelta(t, 0.0018, amount, 1e-12)
	other := NewLogOther()
	other.SetRoot("fund_cost_cny", amount)
	other.SetRoot("fund_cost_recorded", 1)
	require.NoError(t, LOG_DB.Create(&Log{Type: LogTypeConsume, ModelName: "expr-model", PromptTokens: 500, CompletionTokens: 100, Quota: 100, Other: other.JSONString()}).Error)
	usage, err := sumLogUsageByModel(0, 0)
	require.NoError(t, err)
	assert.InDelta(t, amount, usage["expr-model"].ExprCost, 1e-12)
	assert.Equal(t, int64(1), usage["expr-model"].ExprCostCount)
	row := fundExplicitModelCostRow(usage["expr-model"], items[0])
	assert.InDelta(t, amount, row.Cost, 1e-12)
	assert.Zero(t, row.UnpricedCalls)
	t.Run("historical estimate refunds once", func(t *testing.T) {
		usage := FundModelUsage{ConsumeCount: 2, ConsumeQuota: 500000, RefundQuota: 250000}
		row := fundExplicitModelCostRow(usage, items[0])
		assert.InDelta(t, 1.0, row.Cost, 1e-12)
		assert.Equal(t, int64(2), row.UnpricedCalls)
	})
	t.Run("snapshot refund is proportional", func(t *testing.T) {
		row := fundExplicitModelCostRow(FundModelUsage{ConsumeCount: 1, ExprCostCount: 1, ExprCost: 4, ConsumeQuota: 500000, RefundQuota: 250000}, items[0])
		assert.InDelta(t, 2.0, row.Cost, 1e-12)
	})
	t.Run("measured task cost is independent of selling refund", func(t *testing.T) {
		row := fundExplicitModelCostRow(FundModelUsage{ConsumeCount: 1, ExprCostCount: 1, ExprCost: 3, ExprSettledCost: 3, ConsumeQuota: 500000, RefundQuota: 250000}, items[0])
		assert.InDelta(t, 3.0, row.Cost, 1e-12)
	})
}

func TestFundEntryValidationAndCRUD(t *testing.T) {
	fundFixture(t)
	for _, tc := range []struct {
		name   string
		fields FundEntry
		want   error
	}{
		{"valid withdraw", FundEntry{EntryType: FundEntryTypeProfitWithdraw, Amount: 100}, nil},
		{"valid adjustment", FundEntry{EntryType: FundEntryTypeAdjustment, Amount: -12.5}, nil},
		{"unknown type", FundEntry{EntryType: "gift", Amount: 100}, ErrFundEntryInvalid},
		{"non-positive withdraw", FundEntry{EntryType: FundEntryTypeUpstreamRecharge, Amount: 0}, ErrFundEntryInvalid},
		{"zero adjustment", FundEntry{EntryType: FundEntryTypeAdjustment, Amount: 0}, ErrFundEntryInvalid},
		{"nan amount", FundEntry{EntryType: FundEntryTypeIncomeExtra, Amount: math.NaN()}, ErrFundEntryInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			entry := tc.fields
			err := CreateFundEntry(&entry)
			if tc.want != nil {
				require.ErrorIs(t, err, tc.want)
				return
			}
			require.NoError(t, err)
			assert.Positive(t, entry.Id)
			assert.NotZero(t, entry.CreateTime)
			require.NoError(t, DeleteFundEntry(entry.Id))
		})
	}

	entry := &FundEntry{EntryType: FundEntryTypeProfitWithdraw, Amount: 100, Note: "first", OperatorId: 1}
	require.NoError(t, CreateFundEntry(entry))
	require.NoError(t, UpdateFundEntry(entry.Id, &FundEntry{EntryType: FundEntryTypeUpstreamRecharge, Amount: 260, Note: "updated", CreateTime: entry.CreateTime}))
	var saved FundEntry
	require.NoError(t, DB.First(&saved, "id = ?", entry.Id).Error)
	assert.Equal(t, FundEntryTypeUpstreamRecharge, saved.EntryType)
	assert.Equal(t, 260.0, saved.Amount)
	assert.Equal(t, "updated", saved.Note)
	require.ErrorIs(t, UpdateFundEntry(entry.Id, &FundEntry{EntryType: FundEntryTypeProfitWithdraw, Amount: -5}), ErrFundEntryInvalid)

	other := &FundEntry{EntryType: FundEntryTypeAdjustment, Amount: -10, OperatorId: 1}
	require.NoError(t, CreateFundEntry(other))
	items, total, err := ListFundEntries(FundEntryTypeUpstreamRecharge, 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(1), total)
	assert.Equal(t, entry.Id, items[0].Id)
	items, total, err = ListFundEntries("", 0, 10)
	require.NoError(t, err)
	assert.Equal(t, int64(2), total)
	assert.Len(t, items, 2)

	sums, err := SumFundEntriesByType()
	require.NoError(t, err)
	assert.Equal(t, 260.0, sums[FundEntryTypeUpstreamRecharge])
	assert.Equal(t, -10.0, sums[FundEntryTypeAdjustment])

	require.NoError(t, DeleteFundEntry(other.Id))
	require.ErrorIs(t, DeleteFundEntry(other.Id), gorm.ErrRecordNotFound)
}

func TestFundSummaryMath(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostMode = operation_setting.FundCostModeUnitPrice
	operation_setting.FundCostUnitPrice = 3

	quotaPerUnit := int64(common.QuotaPerUnit)
	now := time.Now().Unix()
	for _, row := range []*TopUp{
		{UserId: 1, Amount: 1000, Money: 1000, TradeNo: "epay-1", PaymentProvider: "epay", Status: common.TopUpStatusSuccess, CreateTime: now, CompleteTime: now},
		{UserId: 1, Amount: 50, Money: 50, TradeNo: "epay-2", PaymentProvider: "epay", Status: common.TopUpStatusSuccess, CreateTime: now, CompleteTime: now},
		{UserId: 2, Amount: 100, Money: 100, TradeNo: "stripe-1", PaymentProvider: "stripe", Status: common.TopUpStatusSuccess, CreateTime: now, CompleteTime: now},
		{UserId: 2, Amount: 80, Money: 80, TradeNo: "epay-3", PaymentProvider: "epay", Status: common.TopUpStatusPending, CreateTime: now},
	} {
		require.NoError(t, DB.Create(row).Error)
	}
	require.NoError(t, DB.Create(&User{Username: "fund-user", Status: common.UserStatusEnabled, Quota: int(quotaPerUnit)}).Error)
	for _, log := range []*Log{
		{UserId: 1, Type: LogTypeConsume, Quota: int(quotaPerUnit) * 150, ModelName: "gpt-a", CreatedAt: now, PromptTokens: 1_500_000, CompletionTokens: 300_000, Other: `{"cache_tokens":200000}`},
		{UserId: 1, Type: LogTypeConsume, Quota: int(quotaPerUnit) * 2, ModelName: "gpt-b", CreatedAt: now, PromptTokens: 1_000_000, CompletionTokens: 500_000, Other: `{"cache_tokens":400000,"cache_creation_tokens":100000}`},
		{UserId: 1, Type: LogTypeRefund, Quota: int(quotaPerUnit) * 1, ModelName: "gpt-b", CreatedAt: now, Other: `{}`},
	} {
		require.NoError(t, LOG_DB.Create(log).Error)
	}
	// gpt-b 显式按维度设置成本（¥/1M tokens），gpt-a 未设置走全局默认 quota 口径
	require.NoError(t, CreateFundModelCost(&FundModelCost{
		ModelName: "gpt-b", PriceType: FundModelPriceTypeToken,
		InputCost: 6, OutputCost: 12, CacheReadCost: 1.5, CacheWriteCost: 3,
		Source: FundModelCostSourceManual,
	}))
	for _, entry := range []*FundEntry{
		{EntryType: FundEntryTypeProfitWithdraw, Amount: 200, OperatorId: 1, CreateTime: now},
		{EntryType: FundEntryTypeUpstreamRecharge, Amount: 350, OperatorId: 1, CreateTime: now},
		{EntryType: FundEntryTypeIncomeExtra, Amount: 50, OperatorId: 1, CreateTime: now},
		{EntryType: FundEntryTypeAdjustment, Amount: -10, OperatorId: 1, CreateTime: now},
	} {
		require.NoError(t, CreateFundEntry(entry))
	}

	summary, err := GetFundSummary()
	require.NoError(t, err)
	assert.Equal(t, 1050.0, summary.Income.Total)
	assert.Equal(t, 152.0, summary.ConsumedUSD)
	assert.Equal(t, 1.0, summary.RefundedUSD)
	assert.Equal(t, 151.0, summary.NetConsumedUSD)
	// 成本按模型折算：gpt-a 默认口径净 150 × 3 = 450；
	// gpt-b 分维度 = (1M×6 + 0.5M×12 + 0.4M×1.5 + 0.1M×3)/1M = 12.9，
	// 退款 $1 按平均成本率 12.9/2 抵扣 6.45 → 6.45
	assert.Equal(t, 3.0, summary.CostUnitPrice)
	assert.Equal(t, 100.0, summary.CostRatio)
	assert.Equal(t, 456.45, summary.CostTotal)
	assert.Equal(t, 643.55, summary.RealizedProfit)
	assert.Equal(t, 1.0, summary.UserRemainingUSD)
	assert.Equal(t, 3.0, summary.FutureCost)
	assert.Equal(t, 50.0, summary.ExtraIncome)
	assert.Equal(t, 200.0, summary.Withdrawn)
	assert.Equal(t, 350.0, summary.UpstreamSpent)
	assert.Equal(t, -10.0, summary.Adjustment)
	// 可再抽利润 = (1050 + 50 − 456.45) − 200 − 3
	assert.Equal(t, 440.55, summary.AvailableProfit)
	// 账面余额 = 1050 + 50 − 200 − 350 − 10
	assert.Equal(t, 540.0, summary.BookBalance)
	assert.Equal(t, 99.45, summary.ReservedPrincipal)

	// 按模型成本明细按成本降序
	require.Len(t, summary.CostByModel, 2)
	assert.Equal(t, "gpt-a", summary.CostByModel[0].ModelName)
	assert.Equal(t, FundModelPriceTypeDefault, summary.CostByModel[0].PriceType)
	assert.Equal(t, 150.0, summary.CostByModel[0].ConsumedUSD)
	assert.Equal(t, 3.0, summary.CostByModel[0].CostPerUSD)
	assert.Equal(t, 450.0, summary.CostByModel[0].Cost)
	assert.Equal(t, "gpt-b", summary.CostByModel[1].ModelName)
	assert.Equal(t, FundModelPriceTypeToken, summary.CostByModel[1].PriceType)
	assert.Equal(t, 1_000_000.0, summary.CostByModel[1].InputTokens)
	assert.Equal(t, 500_000.0, summary.CostByModel[1].OutputTokens)
	assert.Equal(t, 400_000.0, summary.CostByModel[1].CacheReadTokens)
	assert.Equal(t, 100_000.0, summary.CostByModel[1].CacheWriteTokens)
	assert.Equal(t, 6.0, summary.CostByModel[1].InputCost)
	assert.Equal(t, 12.0, summary.CostByModel[1].OutputCost)
	assert.Equal(t, 1.5, summary.CostByModel[1].CacheReadCost)
	assert.Equal(t, 3.0, summary.CostByModel[1].CacheWriteCost)
	assert.Equal(t, 6.45, summary.CostByModel[1].Cost)
	assert.Equal(t, 6.45, summary.CostByModel[1].CostPerUSD)

	require.Len(t, summary.Monthly, 12)
	current := summary.Monthly[len(summary.Monthly)-1]
	assert.Equal(t, time.Now().Format("2006-01"), current.Month)
	assert.Equal(t, 1050.0, current.Income)
	assert.Equal(t, 151.0, current.ConsumedUSD)
	assert.Equal(t, 456.45, current.Cost)
	assert.Equal(t, 593.55, current.Profit)

	// 比例模式：默认口径切换为 Price × 比例，显式设置模型的单价不受影响
	operation_setting.FundCostMode = operation_setting.FundCostModeRatio
	operation_setting.FundCostRatio = 50
	operation_setting.Price = 7.3
	summary, err = GetFundSummary()
	require.NoError(t, err)
	assert.Equal(t, 50.0, summary.CostRatio)
	assert.Equal(t, 3.65, summary.CostUnitPrice)
	assert.Equal(t, 553.95, summary.CostTotal)
	require.Len(t, summary.CostByModel, 2)
	assert.Equal(t, 3.65, summary.CostByModel[0].CostPerUSD)
	assert.Equal(t, 547.5, summary.CostByModel[0].Cost)
	assert.Equal(t, 6.45, summary.CostByModel[1].Cost)
}

func TestFundModelCostCRUD(t *testing.T) {
	fundFixture(t)
	for _, tc := range []struct {
		name   string
		fields FundModelCost
		want   error
	}{
		{"valid token cost", FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, InputCost: 6, OutputCost: 12, CacheReadCost: 1.5, CacheWriteCost: 3, Source: FundModelCostSourceManual}, nil},
		{"valid zero cost", FundModelCost{ModelName: "free-model", PriceType: FundModelPriceTypeToken, Source: FundModelCostSourceManual}, nil},
		{"valid call cost", FundModelCost{ModelName: "mj", PriceType: FundModelPriceTypeCall, CallCost: 0.75, Source: FundModelCostSourceManual}, nil},
		{"empty name", FundModelCost{ModelName: "  ", PriceType: FundModelPriceTypeToken, Source: FundModelCostSourceManual}, ErrFundModelCostInvalid},
		{"negative cost", FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, InputCost: -1, Source: FundModelCostSourceManual}, ErrFundModelCostInvalid},
		{"huge cost", FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, OutputCost: 1e8, Source: FundModelCostSourceManual}, ErrFundModelCostInvalid},
		{"unknown price type", FundModelCost{ModelName: "gpt-a", PriceType: "gift", Source: FundModelCostSourceManual}, ErrFundModelCostInvalid},
		{"unknown source", FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, Source: "gift"}, ErrFundModelCostInvalid},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cost := tc.fields
			err := CreateFundModelCost(&cost)
			if tc.want != nil {
				require.ErrorIs(t, err, tc.want)
				return
			}
			require.NoError(t, err)
			assert.Positive(t, cost.Id)
			assert.NotZero(t, cost.UpdateTime)
			require.NoError(t, DeleteFundModelCost(cost.Id))
		})
	}

	require.NoError(t, CreateFundModelCost(&FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, InputCost: 6, OutputCost: 12, CacheReadCost: 1.5, CacheWriteCost: 3, Source: FundModelCostSourceManual}))
	require.Error(t, CreateFundModelCost(&FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, Source: FundModelCostSourceManual}), "duplicate model name must be rejected")
	require.NoError(t, CreateFundModelCost(&FundModelCost{ModelName: "mj", PriceType: FundModelPriceTypeCall, CallCost: 0.75, Source: FundModelCostSourceManual}))
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, items, 2)
	assert.Equal(t, "gpt-a", items[0].ModelName)
	require.NoError(t, UpdateFundModelCost(items[0].Id, &FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, InputCost: 5.5, OutputCost: 11, CacheReadCost: 0.55, CacheWriteCost: 6.6}))
	var updated FundModelCost
	require.NoError(t, DB.First(&updated, "id = ?", items[0].Id).Error)
	assert.Equal(t, 5.5, updated.InputCost)
	assert.Equal(t, 11.0, updated.OutputCost)
	assert.Equal(t, 0.55, updated.CacheReadCost)
	assert.Equal(t, 6.6, updated.CacheWriteCost)
	assert.Equal(t, FundModelCostSourceManual, updated.Source)
	require.ErrorIs(t, UpdateFundModelCost(items[0].Id, &FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken, InputCost: -1}), ErrFundModelCostInvalid)
	require.ErrorIs(t, UpdateFundModelCost(99999, &FundModelCost{ModelName: "gpt-a", PriceType: FundModelPriceTypeToken}), gorm.ErrRecordNotFound)
	require.NoError(t, DeleteFundModelCost(items[1].Id))
	require.ErrorIs(t, DeleteFundModelCost(items[1].Id), gorm.ErrRecordNotFound)
}

func TestFundModelCostDerive(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostMode = operation_setting.FundCostModeUnitPrice
	operation_setting.FundCostUnitPrice = 3
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"gpt-a":2,"gpt-skip":2}`))
	require.NoError(t, ratio_setting.UpdateModelPriceByJSONString(`{"mj":0.5}`))

	upstreams := []FundUpstreamRatioData{
		{
			Name: "primary",
			Data: map[string]any{
				"model_ratio":        map[string]any{"gpt-a": 1.0, "gpt-unknown": 3.0},
				"completion_ratio":   map[string]any{"gpt-a": 4.0},
				"cache_ratio":        map[string]any{"gpt-a": 0.1},
				"create_cache_ratio": map[string]any{"gpt-a": 1.25},
				"model_price":        map[string]any{"mj": 0.25},
			},
		},
	}
	updated, keptManual, err := DeriveFundModelCostsFromUpstream(upstreams, false, nil)
	require.NoError(t, err)
	// gpt-a: 输入 = 2×1×3 = 6，输出 = 6×4 = 24，缓存读 = 6×0.1 = 0.6，
	// 缓存写 = 6×1.25 = 7.5；mj: 单次 = 0.25×3 = 0.75；
	// gpt-unknown 我方未定价但上游有倍率，同样按上游口径写入（2×3×3 = 18）
	assert.Equal(t, 3, updated)
	assert.Equal(t, 0, keptManual)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, items, 3)
	byName := map[string]FundModelCost{}
	for _, item := range items {
		byName[item.ModelName] = item
	}
	assert.Equal(t, FundModelPriceTypeToken, byName["gpt-a"].PriceType)
	assert.Equal(t, 6.0, byName["gpt-a"].InputCost)
	assert.Equal(t, 24.0, byName["gpt-a"].OutputCost)
	assert.Equal(t, 0.6, byName["gpt-a"].CacheReadCost)
	assert.Equal(t, 7.5, byName["gpt-a"].CacheWriteCost)
	assert.Equal(t, FundModelCostSourceUpstream, byName["gpt-a"].Source)
	assert.Equal(t, FundModelPriceTypeCall, byName["mj"].PriceType)
	assert.Equal(t, 0.75, byName["mj"].CallCost)

	// 手动设置 + keep_manual：手动值保留，其余继续更新
	manual := byName["gpt-a"]
	manual.Id = 0
	manual.InputCost = 9
	manual.OutputCost = 18
	manual.CacheReadCost = 0.9
	manual.CacheWriteCost = 9.9
	manual.Source = FundModelCostSourceManual
	require.NoError(t, DB.Model(&FundModelCost{}).Where("id = ?", byName["gpt-a"].Id).Updates(map[string]any{
		"input_cost": manual.InputCost, "output_cost": manual.OutputCost,
		"cache_read_cost": manual.CacheReadCost, "cache_write_cost": manual.CacheWriteCost,
		"source": manual.Source,
	}).Error)
	updated, keptManual, err = DeriveFundModelCostsFromUpstream(upstreams, true, nil)
	require.NoError(t, err)
	// gpt-a 保留手动值；mj 与 gpt-unknown 继续更新
	assert.Equal(t, 2, updated)
	assert.Equal(t, 1, keptManual)
	items, err = GetAllFundModelCosts()
	require.NoError(t, err)
	for _, item := range items {
		if item.ModelName == "gpt-a" {
			assert.Equal(t, 9.0, item.InputCost)
			assert.Equal(t, FundModelCostSourceManual, item.Source)
		}
		if item.ModelName == "mj" {
			assert.Equal(t, FundModelPriceTypeCall, item.PriceType)
			assert.Equal(t, 0.75, item.CallCost)
			assert.Equal(t, FundModelCostSourceUpstream, item.Source)
		}
	}

	// 不保留手动设置时覆盖
	updated, keptManual, err = DeriveFundModelCostsFromUpstream(upstreams, false, nil)
	require.NoError(t, err)
	assert.Equal(t, 3, updated)
	assert.Equal(t, 0, keptManual)
	items, err = GetAllFundModelCosts()
	require.NoError(t, err)
	for _, item := range items {
		if item.ModelName == "gpt-a" {
			assert.Equal(t, 6.0, item.InputCost)
			assert.Equal(t, 24.0, item.OutputCost)
			assert.Equal(t, FundModelCostSourceUpstream, item.Source)
		}
	}

	_, _, err = DeriveFundModelCostsFromUpstream(nil, false, nil)
	require.ErrorIs(t, err, ErrFundModelCostInvalid)
}

func TestFundModelCostDeriveRejectsInvalidBatchAndRollsBack(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostUnitPrice = 3

	_, _, err := DeriveFundModelCostsFromUpstream([]FundUpstreamRatioData{{Data: map[string]any{
		"model_ratio": map[string]any{"valid-model": 1.0, "": 2.0},
	}}}, false, nil)
	require.ErrorIs(t, err, ErrFundModelCostInvalid)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Empty(t, items)

	_, _, err = DeriveFundModelCostsFromUpstream([]FundUpstreamRatioData{{Data: map[string]any{
		"model_ratio": map[string]any{"valid-model": 1.0},
		"model_price": map[string]any{"invalid-price": math.Inf(1)},
	}}}, false, nil)
	require.ErrorIs(t, err, ErrFundModelCostInvalid)
	items, err = GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Empty(t, items)
}

func TestFundModelCostDeriveRollsBackOnWriteFailure(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostUnitPrice = 3
	require.NoError(t, DB.Exec("CREATE TRIGGER reject_fund_cost BEFORE INSERT ON fund_model_costs WHEN NEW.model_name = 'z-fail' BEGIN SELECT RAISE(ABORT, 'write rejected'); END").Error)

	_, _, err := DeriveFundModelCostsFromUpstream([]FundUpstreamRatioData{{Data: map[string]any{
		"model_ratio": map[string]any{"a-success": 1.0, "z-fail": 2.0},
	}}}, false, nil)
	require.Error(t, err)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Empty(t, items)
}

func TestFundModelCostCurrencyConversion(t *testing.T) {
	fundFixture(t)
	previous := operation_setting.FundUpstreamConversions
	previousGeneral := *operation_setting.GetGeneralSetting()
	t.Cleanup(func() {
		operation_setting.FundUpstreamConversions = previous
		*operation_setting.GetGeneralSetting() = previousGeneral
	})
	operation_setting.Price = 6
	operation_setting.FundCostUnitPrice = 3
	operation_setting.GetGeneralSetting().QuotaDisplayType = operation_setting.QuotaDisplayTypeCustom
	operation_setting.GetGeneralSetting().CustomCurrencyExchangeRate = 2
	common.OptionMapRWMutex.Lock()
	previousOptions := common.OptionMap
	common.OptionMap = make(map[string]string)
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		common.OptionMap = previousOptions
		common.OptionMapRWMutex.Unlock()
	})
	require.NoError(t, DB.AutoMigrate(&Option{}))
	encodedConversion := `{"cny":{"target_currency":"cny","rate":0.5,"source_units_per_credit":10},"site":{"target_currency":"site_currency","rate":0.5,"source_units_per_credit":10}}`
	require.NoError(t, UpdateOptionsBulk(map[string]string{"FundUpstreamConversions": encodedConversion}))
	t.Cleanup(func() { require.NoError(t, DB.Where(&Option{Key: "FundUpstreamConversions"}).Delete(&Option{}).Error) })
	var savedOption Option
	require.NoError(t, DB.Where(&Option{Key: "FundUpstreamConversions"}).First(&savedOption).Error)
	assert.Equal(t, encodedConversion, savedOption.Value)
	assert.Equal(t, encodedConversion, operation_setting.FundUpstreamConversions)
	upstreams := []FundUpstreamRatioData{
		{Name: "cny", Data: map[string]any{
			"model_ratio":        map[string]any{"cny-model": 1.0},
			"completion_ratio":   map[string]any{"cny-model": 4.0},
			"cache_ratio":        map[string]any{"cny-model": 0.1},
			"create_cache_ratio": map[string]any{"cny-model": 1.25},
			"model_price":        map[string]any{"cny-call": 0.25},
		}},
		{Name: "site", Data: map[string]any{"model_ratio": map[string]any{"site-model": 1.0}, "model_price": map[string]any{"site-call": 0.25}}},
		{Name: "legacy", Data: map[string]any{"model_ratio": map[string]any{"legacy-model": 1.0}}},
	}
	updated, kept, err := DeriveFundModelCostsFromUpstream(upstreams, false, nil)
	require.NoError(t, err)
	assert.Equal(t, 5, updated)
	assert.Zero(t, kept)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	byName := make(map[string]FundModelCost)
	for _, item := range items {
		byName[item.ModelName] = item
	}
	assert.Equal(t, 10.0, byName["cny-model"].InputCost)
	assert.Equal(t, 40.0, byName["cny-model"].OutputCost)
	assert.Equal(t, 1.0, byName["cny-model"].CacheReadCost)
	assert.Equal(t, 12.5, byName["cny-model"].CacheWriteCost)
	assert.Equal(t, 1.25, byName["cny-call"].CallCost)
	assert.Equal(t, 30.0, byName["site-model"].InputCost)
	assert.Equal(t, 3.75, byName["site-call"].CallCost)
	assert.Equal(t, 6.0, byName["legacy-model"].InputCost)

	operation_setting.FundUpstreamConversions = `{"cny":{"target_currency":"cny","rate":0.000001,"source_units_per_credit":1}}`
	_, _, err = DeriveFundModelCostsFromUpstream(upstreams[:1], false, nil)
	require.NoError(t, err)
	var tiny FundModelCost
	require.NoError(t, DB.First(&tiny, "model_name = ?", "cny-call").Error)
	assert.InDelta(t, 0.00000025, tiny.CallCost, 1e-15, "small positive costs must not round down to free")
	_, _, err = DeriveFundModelCostsFromUpstream([]FundUpstreamRatioData{{Name: "cny", Data: map[string]any{"model_price": map[string]any{"free-call": 0.0}}}}, false, nil)
	require.NoError(t, err)
	var free FundModelCost
	require.NoError(t, DB.First(&free, "model_name = ?", "free-call").Error)
	assert.Zero(t, free.CallCost, "explicit free prices remain valid")

	operation_setting.FundUpstreamConversions = `{"cny":{"target_currency":"cny","rate":0,"source_units_per_credit":10}}`
	_, _, err = DeriveFundModelCostsFromUpstream(upstreams, false, nil)
	require.Error(t, err)
	var saved FundModelCost
	require.NoError(t, DB.First(&saved, "model_name = ?", "cny-model").Error)
	assert.InDelta(t, 0.000002, saved.InputCost, 1e-15, "invalid conversion must not overwrite stored costs")
}

func TestFundModelCostDeriveRejectsUnconfiguredConversion(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostMode = operation_setting.FundCostModeUnitPrice
	operation_setting.FundCostUnitPrice = 0
	_, _, err := DeriveFundModelCostsFromUpstream([]FundUpstreamRatioData{{Name: "unconfigured", Data: map[string]any{
		"model_ratio": map[string]any{"paid-model": 1.0},
	}}}, false, nil)
	require.ErrorContains(t, err, "Configure a positive upstream conversion")
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Empty(t, items, "an unconfigured exchange rate must not create zero costs")
}

func TestFundModelCostPreviewAndConfirmedImport(t *testing.T) {
	fundFixture(t)
	operation_setting.FundCostUnitPrice = 2
	data := []FundUpstreamRatioData{{Name: "newapi", Data: map[string]any{
		"model_ratio":      map[string]any{"alpha": 1.0, "beta": 2.0},
		"completion_ratio": map[string]any{"alpha": 2.0, "beta": 2.0},
	}}}
	preview, err := PreviewFundModelCostsFromUpstream(data)
	require.NoError(t, err)
	require.Len(t, preview, 2)
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Empty(t, items, "preview must not write")

	updated, kept, err := DeriveFundModelCostsFromUpstream(data, false, map[string]struct{}{"alpha": {}})
	require.NoError(t, err)
	assert.Equal(t, 1, updated)
	assert.Zero(t, kept)
	items, err = GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, "alpha", items[0].ModelName)
	assert.Equal(t, FundModelPriceTypeToken, items[0].PriceType)
}

func TestFundModelCostBatchDelete(t *testing.T) {
	fundFixture(t)
	for _, name := range []string{"model-a", "model-b", "model-c"} {
		require.NoError(t, CreateFundModelCost(&FundModelCost{ModelName: name, PriceType: FundModelPriceTypeToken, InputCost: 2, Source: FundModelCostSourceManual}))
	}
	items, err := GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, items, 3)
	deleted, err := DeleteFundModelCosts([]int{items[0].Id, items[1].Id, items[0].Id})
	require.NoError(t, err)
	assert.Equal(t, int64(2), deleted)
	remaining, err := GetAllFundModelCosts()
	require.NoError(t, err)
	require.Len(t, remaining, 1)
	assert.Equal(t, items[2].Id, remaining[0].Id)
	_, err = DeleteFundModelCosts([]int{remaining[0].Id, -1})
	require.ErrorIs(t, err, ErrFundModelCostInvalid)
	remaining, err = GetAllFundModelCosts()
	require.NoError(t, err)
	assert.Len(t, remaining, 1, "invalid batches must not delete valid rows")
}

func TestFundManagementDatabaseMatrix(t *testing.T) {
	for _, dialect := range []string{"sqlite", "mysql", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			var driver gorm.Dialector
			switch dialect {
			case "sqlite":
				driver = sqlite.Open(":memory:")
			case "mysql":
				dsn := os.Getenv("TEST_MYSQL_DSN")
				if dsn == "" {
					t.Skip("TEST_MYSQL_DSN is not configured")
				}
				config, err := mysqlconfig.ParseDSN(dsn)
				require.NoError(t, err)
				host, _, err := net.SplitHostPort(config.Addr)
				require.NoError(t, err)
				require.True(t, net.ParseIP(host).IsLoopback(), "only loopback test databases are allowed")
				require.True(t, strings.Contains(config.DBName, "test"), "only explicitly named test databases are allowed")
				driver = mysql.Open(dsn)
			case "postgres":
				dsn := os.Getenv("TEST_POSTGRES_DSN")
				if dsn == "" {
					t.Skip("TEST_POSTGRES_DSN is not configured")
				}
				parsed, err := url.Parse(dsn)
				require.NoError(t, err)
				require.True(t, net.ParseIP(parsed.Hostname()).IsLoopback(), "only loopback test databases are allowed")
				require.True(t, strings.Contains(parsed.Path, "test"), "only explicitly named test databases are allowed")
				driver = postgres.Open(dsn)
			}
			prefix := fmt.Sprintf("fund_%d_", time.Now().UnixNano())
			db, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: prefix}})
			require.NoError(t, err)
			connection, err := db.DB()
			require.NoError(t, err)
			if dialect == "sqlite" {
				connection.SetMaxOpenConns(1)
			} else {
				connection.SetMaxOpenConns(8)
			}
			previousDB, previousLogDB := DB, LOG_DB
			previousType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
			DB = db
			LOG_DB = db
			common.SetMainDatabaseType(common.DatabaseType(dialect))
			common.SetLogDatabaseType(common.DatabaseType(dialect))
			initCol()
			t.Cleanup(func() {
				require.NoError(t, db.Migrator().DropTable(&Option{}, &FundModelCost{}, &FundEntry{}, &TopUp{}, &Log{}, &User{}))
				DB, LOG_DB = previousDB, previousLogDB
				common.SetMainDatabaseType(previousType)
				common.SetLogDatabaseType(previousLogType)
				initCol()
				require.NoError(t, connection.Close())
			})
			t.Run("fresh cost schema is idempotent", func(t *testing.T) {
				fresh, err := gorm.Open(driver, &gorm.Config{NamingStrategy: schema.NamingStrategy{TablePrefix: prefix + "fresh_"}})
				require.NoError(t, err)
				connection, err := fresh.DB()
				require.NoError(t, err)
				defer func() {
					require.NoError(t, fresh.Migrator().DropTable(&FundModelCost{}))
					require.NoError(t, connection.Close())
				}()
				require.NoError(t, fresh.AutoMigrate(&FundModelCost{}))
				require.NoError(t, fresh.AutoMigrate(&FundModelCost{}))
				cost := FundModelCost{ModelName: "fresh", PriceType: "expression", BillingExpr: `tier("base", p * 1)`, ExprUnitCost: 1, Source: "manual"}
				require.NoError(t, fresh.Create(&cost).Error)
				duplicate := cost
				duplicate.Id = 0
				require.Error(t, fresh.Create(&duplicate).Error, "model name must remain unique")
			})
			// 升级路径：先建 User 表并写入存量用户，再迁移两次证明幂等。
			require.NoError(t, db.AutoMigrate(&User{}))
			user := &User{Username: "preserved-user", AffCode: "preserved", Status: common.UserStatusEnabled, Quota: 100}
			require.NoError(t, db.Create(user).Error)
			type legacyFundModelCost struct {
				Id             int     `gorm:"primaryKey"`
				ModelName      string  `gorm:"type:varchar(255);uniqueIndex;not null"`
				PriceType      string  `gorm:"type:varchar(10);not null;default:'token'"`
				InputCost      float64 `gorm:"not null;default:0"`
				OutputCost     float64 `gorm:"not null;default:0"`
				CacheReadCost  float64 `gorm:"not null;default:0"`
				CacheWriteCost float64 `gorm:"not null;default:0"`
				CallCost       float64 `gorm:"not null;default:0"`
				CostPerUSD     float64 `gorm:"not null;default:0"`
				Source         string  `gorm:"type:varchar(20);not null"`
				UpdateTime     int64   `gorm:"bigint;not null"`
			}
			table := db.NamingStrategy.TableName("FundModelCost")
			require.NoError(t, db.Table(table).AutoMigrate(&legacyFundModelCost{}))
			require.NoError(t, db.Table(table).Create(&legacyFundModelCost{ModelName: "preserved-cost", PriceType: "token", InputCost: 3, Source: "manual"}).Error)
			require.NoError(t, db.AutoMigrate(&FundModelCost{}, &FundEntry{}, &TopUp{}, &Log{}))
			require.NoError(t, db.AutoMigrate(&FundModelCost{}, &FundEntry{}, &TopUp{}, &Log{}))
			var preserved FundModelCost
			require.NoError(t, db.Where("model_name = ?", "preserved-cost").First(&preserved).Error)
			assert.Equal(t, 3.0, preserved.InputCost)
			assert.Empty(t, preserved.BillingExpr)
			assert.Nil(t, preserved.Multiplier)
			require.NoError(t, db.First(user, user.Id).Error)
			assert.Equal(t, 100, user.Quota)
			var version string
			query := "SELECT version()"
			if dialect == "sqlite" {
				query = "SELECT sqlite_version()"
			}
			require.NoError(t, db.Raw(query).Scan(&version).Error)
			t.Logf("database: %s", version)
			t.Run("entry crud", TestFundEntryValidationAndCRUD)
			t.Run("model cost crud", TestFundModelCostCRUD)
			t.Run("model cost derive", TestFundModelCostDerive)
			t.Run("model cost currency conversion", TestFundModelCostCurrencyConversion)
			t.Run("unconfigured conversion rejected", TestFundModelCostDeriveRejectsUnconfiguredConversion)
			t.Run("expression sync and cost aggregation", TestFundModelCostExpressionSync)
			t.Run("model cost batch delete", TestFundModelCostBatchDelete)
			t.Run("summary math", TestFundSummaryMath)
		})
	}
}
