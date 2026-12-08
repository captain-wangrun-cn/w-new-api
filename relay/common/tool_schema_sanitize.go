package common

import (
	"bytes"
	"io"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

var nullableSchemaArrayOrObjectKeys = []string{
	"anyOf",
	"oneOf",
	"allOf",
	"prefixItems",
	"enum",
	"$defs",
	"definitions",
	"dependencies",
	"dependentSchemas",
}

// SanitizeOutboundToolSchemaIfEnabled normalizes invalid null or omitted object schema fields
// in tool definitions when the channel explicitly opts in via sanitize_tool_schema.
func SanitizeOutboundToolSchemaIfEnabled(info *RelayInfo, jsonData []byte) ([]byte, error) {
	if info == nil || info.ChannelMeta == nil || !info.ChannelSetting.SanitizeToolSchema {
		return jsonData, nil
	}
	return SanitizeToolSchemaJSON(jsonData)
}

// NewOutboundBodyFromPassThroughStorage returns the replayable pass-through body reader,
// sanitizing outbound tool JSON schemas first when SanitizeToolSchema is enabled on the channel.
func NewOutboundBodyFromPassThroughStorage(info *RelayInfo, storage common.BodyStorage) (common.ReplayableBody, io.Closer, error) {
	if info == nil || info.ChannelMeta == nil || !info.ChannelSetting.SanitizeToolSchema {
		return common.NewReplayableBodyReader(storage), io.NopCloser(bytes.NewReader(nil)), nil
	}
	raw, err := storage.Bytes()
	if err != nil {
		return nil, nil, err
	}
	sanitized, err := SanitizeToolSchemaJSON(raw)
	if err != nil {
		return nil, nil, err
	}
	return NewOutboundJSONBody(sanitized)
}

// SanitizeToolSchemaJSON removes null schema keywords and normalizes object schemas
// (e.g. "required": null or omitted "required" on object nodes -> "required": [])
// without modifying message content payloads.
func SanitizeToolSchemaJSON(jsonData []byte) ([]byte, error) {
	if len(jsonData) == 0 ||
		(!bytes.Contains(jsonData, []byte("tools")) &&
			!bytes.Contains(jsonData, []byte("response_format")) &&
			!bytes.Contains(jsonData, []byte("schema")) &&
			!bytes.Contains(jsonData, []byte("Schema"))) {
		return jsonData, nil
	}

	var data map[string]any
	if err := common.Unmarshal(jsonData, &data); err != nil {
		return jsonData, nil
	}

	modified := false
	if tools, ok := data["tools"].([]any); ok {
		for _, item := range tools {
			toolMap, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if sanitizeSchemaField(toolMap, "parameters") {
				modified = true
			}
			if sanitizeSchemaField(toolMap, "input_schema") {
				modified = true
			}
			if fnMap, ok := toolMap["function"].(map[string]any); ok {
				if sanitizeSchemaField(fnMap, "parameters") {
					modified = true
				}
				if sanitizeSchemaField(fnMap, "parametersJsonSchema") {
					modified = true
				}
			}
			for _, declKey := range []string{"functionDeclarations", "function_declarations"} {
				if decls, ok := toolMap[declKey].([]any); ok {
					for _, decl := range decls {
						declMap, ok := decl.(map[string]any)
						if !ok {
							continue
						}
						if sanitizeSchemaField(declMap, "parameters") {
							modified = true
						}
						if sanitizeSchemaField(declMap, "parametersJsonSchema") {
							modified = true
						}
					}
				}
			}
		}
	}

	if respFmt, ok := data["response_format"].(map[string]any); ok {
		if jsonSchema, ok := respFmt["json_schema"].(map[string]any); ok {
			if sanitizeSchemaField(jsonSchema, "schema") {
				modified = true
			}
		}
	}
	if textCfg, ok := data["text"].(map[string]any); ok {
		if formatCfg, ok := textCfg["format"].(map[string]any); ok {
			if sanitizeSchemaField(formatCfg, "schema") {
				modified = true
			}
		}
	}
	for _, cfgKey := range []string{"generationConfig", "generation_config"} {
		if genCfg, ok := data[cfgKey].(map[string]any); ok {
			for _, schemaKey := range []string{"responseSchema", "responseJsonSchema", "response_schema", "response_json_schema"} {
				if sanitizeSchemaField(genCfg, schemaKey) {
					modified = true
				}
			}
		}
	}

	if !modified {
		return jsonData, nil
	}
	sanitized, err := common.Marshal(data)
	if err != nil {
		return jsonData, nil
	}
	return sanitized, nil
}

func sanitizeSchemaField(parent map[string]any, key string) bool {
	node, exists := parent[key]
	if !exists || node == nil {
		return false
	}
	return sanitizeSchemaNode(node)
}

func sanitizeSchemaNode(node any) bool {
	schemaMap, ok := node.(map[string]any)
	if !ok {
		return false
	}

	modified := false
	typeStr, _ := schemaMap["type"].(string)
	normalizedType := strings.ToLower(strings.TrimSpace(typeStr))
	_, hasProperties := schemaMap["properties"]
	isObjectSchema := normalizedType == "object" || (normalizedType == "" && hasProperties)

	if val, exists := schemaMap["required"]; exists {
		if val == nil {
			if normalizedType == "" || isObjectSchema {
				schemaMap["required"] = []any{}
			} else {
				delete(schemaMap, "required")
			}
			modified = true
		}
	} else if isObjectSchema {
		schemaMap["required"] = []any{}
		modified = true
	}

	if val, exists := schemaMap["properties"]; exists {
		if val == nil {
			if isObjectSchema {
				schemaMap["properties"] = map[string]any{}
			} else {
				delete(schemaMap, "properties")
			}
			modified = true
		}
	} else if normalizedType == "object" {
		schemaMap["properties"] = map[string]any{}
		modified = true
	}

	for _, key := range nullableSchemaArrayOrObjectKeys {
		if val, exists := schemaMap[key]; exists && val == nil {
			delete(schemaMap, key)
			modified = true
		}
	}

	for _, mapKey := range []string{"properties", "patternProperties", "$defs", "definitions", "dependentSchemas"} {
		if subMap, ok := schemaMap[mapKey].(map[string]any); ok {
			for _, propSchema := range subMap {
				if sanitizeSchemaNode(propSchema) {
					modified = true
				}
			}
		}
	}

	for _, listKey := range []string{"prefixItems", "anyOf", "oneOf", "allOf"} {
		if items, ok := schemaMap[listKey].([]any); ok {
			for _, item := range items {
				if sanitizeSchemaNode(item) {
					modified = true
				}
			}
		}
	}

	for _, singleKey := range []string{"items", "additionalProperties", "not", "if", "then", "else"} {
		if sub, exists := schemaMap[singleKey]; exists && sub != nil {
			switch typed := sub.(type) {
			case map[string]any:
				if sanitizeSchemaNode(typed) {
					modified = true
				}
			case []any:
				for _, item := range typed {
					if sanitizeSchemaNode(item) {
						modified = true
					}
				}
			}
		}
	}

	return modified
}
