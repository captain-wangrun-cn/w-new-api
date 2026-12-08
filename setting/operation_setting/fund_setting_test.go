package operation_setting

import (
	"math"
	"strconv"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestFundUpstreamConversionSiteUnits(t *testing.T) {
	previousGeneral := *GetGeneralSetting()
	previousPrice, previousExchange := Price, USDExchangeRate
	t.Cleanup(func() {
		*GetGeneralSetting() = previousGeneral
		Price = previousPrice
		USDExchangeRate = previousExchange
	})
	Price = 6
	USDExchangeRate = 7
	GetGeneralSetting().CustomCurrencyExchangeRate = 2
	for _, tc := range []struct {
		display string
		want    float64
	}{
		{QuotaDisplayTypeUSD, 12},
		{QuotaDisplayTypeCNY, 12.0 / 7},
		{QuotaDisplayTypeCustom, 6},
		{QuotaDisplayTypeTokens, 12 / common.QuotaPerUnit},
	} {
		t.Run(tc.display, func(t *testing.T) {
			GetGeneralSetting().QuotaDisplayType = tc.display
			value, err := (FundUpstreamConversion{TargetCurrency: "site_currency", Rate: 2, SourceUnitsPerCredit: 1}).CNYPerCredit()
			require.NoError(t, err)
			assert.InDelta(t, tc.want, value, 1e-12)
		})
	}
	for _, invalid := range []float64{0, -1, math.Inf(1), math.NaN()} {
		_, err := (FundUpstreamConversion{TargetCurrency: "cny", Rate: invalid, SourceUnitsPerCredit: 1}).CNYPerCredit()
		require.Error(t, err)
	}
}

func TestValidateFundCostOption(t *testing.T) {
	for _, tc := range []struct {
		name  string
		key   string
		value string
		valid bool
	}{
		{name: "unit price lower bound", key: "FundCostUnitPrice", value: "0", valid: true},
		{name: "unit price upper bound", key: "FundCostUnitPrice", value: "10000000", valid: true},
		{name: "unit price above upper bound", key: "FundCostUnitPrice", value: "10000001"},
		{name: "unit price NaN", key: "FundCostUnitPrice", value: "NaN"},
		{name: "unit price positive infinity", key: "FundCostUnitPrice", value: "+Inf"},
		{name: "unit price negative infinity", key: "FundCostUnitPrice", value: "-Inf"},
		{name: "ratio upper bound", key: "FundCostRatio", value: "100", valid: true},
		{name: "ratio above upper bound", key: "FundCostRatio", value: "100.1"},
		{name: "ratio NaN", key: "FundCostRatio", value: strconv.FormatFloat(math.NaN(), 'g', -1, 64)},
		{name: "ratio infinity", key: "FundCostRatio", value: strconv.FormatFloat(math.Inf(1), 'g', -1, 64)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateFundCostOption(tc.key, tc.value)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
	assert.Error(t, ValidateFundCostOption("FundCostUnitPrice", "-1"))
	for _, tc := range []struct {
		name  string
		value string
		valid bool
	}{
		{"empty legacy config", `{}`, true},
		{"CNY conversion", `{"Supplier(7)":{"target_currency":"cny","rate":0.5,"source_units_per_credit":10}}`, true},
		{"site currency conversion", `{"Supplier(7)":{"target_currency":"site_currency","rate":2,"source_units_per_credit":1}}`, true},
		{"unknown currency", `{"Supplier":{"target_currency":"usd","rate":1}}`, false},
		{"zero rate", `{"Supplier":{"target_currency":"cny","rate":0}}`, false},
		{"negative rate", `{"Supplier":{"target_currency":"cny","rate":-1}}`, false},
		{"missing source units", `{"Supplier":{"target_currency":"cny","rate":1}}`, false},
		{"excessive source units", `{"Supplier":{"target_currency":"cny","rate":1,"source_units_per_credit":1e13}}`, false},
		{"empty source name", `{"":{"target_currency":"cny","rate":1,"source_units_per_credit":1}}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateFundCostOption("FundUpstreamConversions", tc.value)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}
