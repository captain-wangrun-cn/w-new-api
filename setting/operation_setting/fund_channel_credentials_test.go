package operation_setting

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestValidateFundChannelCredentials(t *testing.T) {
	for _, tc := range []struct {
		name  string
		value string
		valid bool
	}{
		{"empty", `{}`, true},
		{"dashboard token containing r and n", `{"7":"nap_random_token"}`, true},
		{"carriage return rejected", "{\"7\":\"nap_token\\rvalue\"}", false},
		{"line feed rejected", "{\"7\":\"nap_token\\nvalue\"}", false},
		{"invalid channel ID", `{"0":"nap_token"}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateFundCostOption("FundChannelCredentials", tc.value)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}
