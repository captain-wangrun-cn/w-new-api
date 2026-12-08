package controller

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/gorilla/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The global relay retry loop must honor the failed channel's keyword retry
// budget: a keyword-matched failure retries up to RetryableErrorMaxRetries
// (first attempt excluded), while any other failure stays on the global limit.
func TestRelayKeywordRetryLimitByChannelSetting(t *testing.T) {
	const successBody = `{"id":"completed","status":"completed","usage":{"input_tokens":1000,"output_tokens":1,"total_tokens":1001}}`
	for _, tc := range []struct {
		name         string
		maxRetries   int
		keywords     string
		failMessage  string
		failStatus   int
		failTimes    int32
		wantStatus   int
		wantAttempts int32
	}{
		// keyword max 3 with global 1: three 422 keyword failures then success.
		{name: "keyword retry succeeds within channel budget", maxRetries: 3, keywords: "rate limited", failMessage: "rate limited upstream", failStatus: http.StatusUnprocessableEntity, failTimes: 3, wantStatus: http.StatusOK, wantAttempts: 4},
		// keyword failures exhaust the channel budget, not the global one.
		{name: "keyword retries exhaust channel budget", maxRetries: 3, keywords: "rate limited", failMessage: "rate limited upstream", failStatus: http.StatusUnprocessableEntity, failTimes: 99, wantStatus: http.StatusTooManyRequests, wantAttempts: 4},
		// zero inherits the global limit (global 1 -> one retry).
		{name: "keyword max zero inherits global", maxRetries: 0, keywords: "rate limited", failMessage: "rate limited upstream", failStatus: http.StatusUnprocessableEntity, failTimes: 99, wantStatus: http.StatusTooManyRequests, wantAttempts: 2},
		// a non-keyword failure never uses the channel budget.
		{name: "non-keyword failure uses global limit", maxRetries: 3, keywords: "rate limited", failMessage: "upstream boom", failStatus: http.StatusInternalServerError, failTimes: 99, wantStatus: http.StatusInternalServerError, wantAttempts: 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture := newResponsesWSBillingTest(t, `tier("request", fixed(0.002))`, func(*websocket.Conn, *http.Request) {})
			previousRetryTimes := common.RetryTimes
			common.RetryTimes = 1
			t.Cleanup(func() { common.RetryTimes = previousRetryTimes })

			settings := dto.ChannelSettings{ResponsesWebSocketEnabled: true, RetryableErrorKeywords: tc.keywords, RetryableErrorMaxRetries: tc.maxRetries}
			raw, err := common.Marshal(settings)
			require.NoError(t, err)
			require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", fixture.channel.Id).Update("setting", string(raw)).Error)

			var attempts atomic.Int32
			fixture.httpUpstream = func(w http.ResponseWriter, _ *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				if attempts.Add(1) <= tc.failTimes {
					w.WriteHeader(tc.failStatus)
					_, _ = fmt.Fprintf(w, `{"error":{"message":%q,"type":"server_error","code":"upstream_error"}}`, tc.failMessage)
					return
				}
				_, _ = fmt.Fprint(w, successBody)
			}

			request, err := http.NewRequest(http.MethodPost, fixture.gatewayURL+"/v1/responses", strings.NewReader(`{"model":"ws-billing","input":"hello"}`))
			require.NoError(t, err)
			request.Header.Set("Authorization", "Bearer sk-"+fixture.token.Key)
			request.Header.Set("Content-Type", "application/json")
			response, err := http.DefaultClient.Do(request)
			require.NoError(t, err)
			_, err = io.Copy(io.Discard, response.Body)
			require.NoError(t, err)
			require.NoError(t, response.Body.Close())
			select {
			case <-fixture.httpDone:
			case <-time.After(3 * time.Second):
				t.Fatal("HTTP request did not finish")
			}
			assert.Equal(t, tc.wantStatus, response.StatusCode)
			assert.Equal(t, tc.wantAttempts, attempts.Load(), "unexpected number of upstream attempts")
			// Failed attempts are refunded; only a successful relay charges quota.
			// The refund of the pre-consumed quota is asynchronous.
			wantRemain := 2000
			if tc.wantStatus != http.StatusOK {
				wantRemain = 3000
			}
			assert.Eventually(t, func() bool {
				require.NoError(t, model.DB.First(fixture.token, fixture.token.Id).Error)
				return fixture.token.RemainQuota == wantRemain
			}, 3*time.Second, 10*time.Millisecond, "token remain quota should settle at %d", wantRemain)
		})
	}
}
