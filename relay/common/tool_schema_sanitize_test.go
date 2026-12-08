package common

import (
	"testing"

	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSanitizeOutboundToolSchemaIfEnabled(t *testing.T) {
	rawWithLiteralContent := []byte(`{"model":"gpt-5","tools":[{"type":"function","name":"get_goal","description":"Get goal","parameters":{"type":"object","properties":{"filter":{"type":"object","properties":{},"required":null}},"required":null}}],"input":[{"role":"user","content":"{\"required\":null}"}]}`)

	// Disabled channel keeps payload untouched
	disabledInfo := &RelayInfo{ChannelMeta: &ChannelMeta{ChannelSetting: dto.ChannelSettings{SanitizeToolSchema: false}}}
	gotDisabled, err := SanitizeOutboundToolSchemaIfEnabled(disabledInfo, rawWithLiteralContent)
	require.NoError(t, err)
	assert.Equal(t, string(rawWithLiteralContent), string(gotDisabled))

	// Enabled channel converts null/missing object required & properties into empty arrays/objects
	// while keeping user input content intact.
	enabledInfo := &RelayInfo{ChannelMeta: &ChannelMeta{ChannelSetting: dto.ChannelSettings{SanitizeToolSchema: true}}}
	gotEnabled, err := SanitizeOutboundToolSchemaIfEnabled(enabledInfo, rawWithLiteralContent)
	require.NoError(t, err)
	assert.NotContains(t, string(gotEnabled), `"required":null`)
	assert.Contains(t, string(gotEnabled), `"required":[]`)
	assert.Contains(t, string(gotEnabled), `\"required\":null`)
	assert.Contains(t, string(gotEnabled), `"name":"get_goal"`)

	// Also handles omitted required on object schema (so downstream proxies cannot re-emit required:null),
	// plus OpenAI Chat format and Anthropic Claude input_schema.
	chatAndClaude := []byte(`{"tools":[{"type":"function","function":{"name":"f1","parameters":{"type":"object","required":null}}},{"name":"get_goal","input_schema":{"type":"object","properties":{}}},{"name":"f2","input_schema":{"type":"object","anyOf":[{"type":"object","required":null}],"required":null}}]}`)
	gotMixed, err := SanitizeToolSchemaJSON(chatAndClaude)
	require.NoError(t, err)
	assert.NotContains(t, string(gotMixed), `"required":null`)
	assert.Contains(t, string(gotMixed), `"properties":{},"required":[]`)
}
