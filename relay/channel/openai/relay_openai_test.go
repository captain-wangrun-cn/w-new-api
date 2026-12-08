package openai

import (
	"net/http"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/constant"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const (
	chatRoleFrame = `data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1710000000,"model":"gpt-test","choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}`
	chatTextFrame = `data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1710000000,"model":"gpt-test","choices":[{"index":0,"delta":{"content":"hello"},"finish_reason":null}]}`
	chatStopFrame = `data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1710000000,"model":"gpt-test","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}`
	chatFullFrame = `data: {"id":"chatcmpl_1","object":"chat.completion.chunk","created":1710000000,"model":"gpt-test","choices":[{"index":0,"delta":{"role":"assistant","content":"hello"},"finish_reason":"stop"}],"usage":{"prompt_tokens":7,"completion_tokens":2,"total_tokens":9}}`
	chatDoneFrame = `data: [DONE]`

	upstreamErrorFrame = `data: {"error":{"message":"upstream is busy","type":"server_error","code":"server_error"}}`
)

// runClaudeStream feeds an OpenAI-compatible SSE body to OaiStreamHandler for a
// Claude Messages client and returns what the client received.
func runClaudeStream(t *testing.T, frames []string, optIn bool) (string, *dto.Usage, *types.NewAPIError, *relaycommon.RelayInfo) {
	t.Helper()

	oldMode := gin.Mode()
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() { gin.SetMode(oldMode) })

	oldTimeout := constant.StreamingTimeout
	constant.StreamingTimeout = 30
	t.Cleanup(func() { constant.StreamingTimeout = oldTimeout })

	body := strings.Join(append(frames, ""), "\n")
	c, recorder, resp, info := newResponsesChatTestContext(t, body, true)
	info.RelayFormat = types.RelayFormatClaude
	info.ClaudeConvertInfo = &relaycommon.ClaudeConvertInfo{LastMessagesType: relaycommon.LastMessageTypeNone}
	info.ChannelMeta.ChannelSetting.SanitizeToolSchema = optIn

	usage, apiErr := OaiStreamHandler(c, info, resp)
	return recorder.Body.String(), usage, apiErr, info
}

func TestOaiStreamHandlerOptInStreamOpensWithExactlyOneMessageStart(t *testing.T) {
	cases := []struct {
		name   string
		frames []string
	}{
		{name: "single chunk", frames: []string{chatFullFrame, chatDoneFrame}},
		{name: "two chunks", frames: []string{chatTextFrame, chatStopFrame, chatDoneFrame}},
		{name: "three chunks", frames: []string{chatRoleFrame, chatTextFrame, chatStopFrame, chatDoneFrame}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, _, apiErr, _ := runClaudeStream(t, tc.frames, true)
			require.Nil(t, apiErr)
			assert.Equal(t, 1, strings.Count(got, "event: message_start"))
			requireOrderedSubstrings(t, got, "event: message_start", "event: content_block_start", "event: message_delta", "event: message_stop")
		})
	}
}

func TestOaiStreamHandlerOptInStreamFailsOnUpstreamErrorFrame(t *testing.T) {
	got, usage, apiErr, info := runClaudeStream(t, []string{upstreamErrorFrame, chatDoneFrame}, true)
	require.NotNil(t, apiErr)
	assert.Equal(t, http.StatusInternalServerError, apiErr.StatusCode)
	assert.Contains(t, apiErr.Error(), "upstream is busy")
	assert.Nil(t, usage)
	assert.NotContains(t, got, "event: message_")
	assert.True(t, info.StreamStatus.ResponseFailed())

	// Without the opt-in switch the frame keeps its legacy handling.
	_, legacyUsage, legacyErr, _ := runClaudeStream(t, []string{upstreamErrorFrame, chatDoneFrame}, false)
	assert.Nil(t, legacyErr)
	assert.NotNil(t, legacyUsage)
}

func TestOaiStreamHandlerOptInStreamMidStreamErrorFrameDoesNotFakeCompletion(t *testing.T) {
	got, usage, apiErr, info := runClaudeStream(t, []string{chatRoleFrame, chatTextFrame, upstreamErrorFrame, chatDoneFrame}, true)
	assert.Nil(t, apiErr)
	assert.NotNil(t, usage)
	assert.Contains(t, got, `"text":"hello"`)
	assert.NotContains(t, got, "event: message_delta")
	assert.NotContains(t, got, "event: message_stop")
	assert.True(t, info.StreamStatus.ResponseFailed())
}

func TestOaiStreamHandlerOptInStreamFailsOnStreamWithoutOutput(t *testing.T) {
	junkFrame := `data: {"id":"chatcmpl_1","object":"chat.completion.chunk","model":"gpt-test","choices":[{"index":0,"delta":{},"finish_reason":null}]}`
	finishedEmptyFrame := `data: {"id":"chatcmpl_1","object":"chat.completion.chunk","model":"gpt-test","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}`

	got, usage, apiErr, info := runClaudeStream(t, []string{junkFrame, chatDoneFrame}, true)
	require.NotNil(t, apiErr)
	assert.Nil(t, usage)
	assert.Empty(t, got)
	assert.True(t, info.StreamStatus.ResponseFailed())

	// A stream the upstream closed with a stop reason is a real (empty) answer.
	finished, finishedUsage, finishedErr, _ := runClaudeStream(t, []string{finishedEmptyFrame, chatDoneFrame}, true)
	assert.Nil(t, finishedErr)
	assert.NotNil(t, finishedUsage)
	assert.Contains(t, finished, "event: message_stop")

	// Without the opt-in switch the output-less stream keeps its legacy handling.
	_, legacyUsage, legacyErr, _ := runClaudeStream(t, []string{junkFrame, chatDoneFrame}, false)
	assert.Nil(t, legacyErr)
	assert.NotNil(t, legacyUsage)
}

func TestUpstreamStreamErrorIgnoresNonErrorFrames(t *testing.T) {
	cases := []struct {
		name string
		data string
	}{
		{name: "text chunk", data: `{"id":"chatcmpl_1","choices":[{"index":0,"delta":{"content":"fix the \"error\" handler"},"finish_reason":null}]}`},
		{name: "null error field", data: `{"id":"chatcmpl_1","choices":[],"error":null}`},
		{name: "boolean error field", data: `{"id":"chatcmpl_1","choices":[],"error":false}`},
		{name: "error object without message", data: `{"error":{"type":"server_error"}}`},
		{name: "content chunk carrying an error field", data: `{"choices":[{"index":0,"delta":{"content":"ok"}}],"error":{"message":"partial"}}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Nil(t, upstreamStreamError(tc.data))
		})
	}

	apiErr := upstreamStreamError(`{"error":"upstream is busy"}`)
	require.NotNil(t, apiErr)
	assert.Contains(t, apiErr.Error(), "upstream is busy")
}
