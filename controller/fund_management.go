package controller

import (
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

func GetFundSummary(c *gin.Context) {
	summary, err := model.GetFundSummary()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, summary)
}

// GetFundProfit 按时间窗返回利润快照；start/end 为秒级时间戳，缺省为当日。
func GetFundProfit(c *gin.Context) {
	now := time.Now()
	year, month, day := now.Date()
	start, err := strconv.ParseInt(c.Query("start"), 10, 64)
	if err != nil || start <= 0 {
		start = time.Date(year, month, day, 0, 0, 0, 0, now.Location()).Unix()
	}
	end, err := strconv.ParseInt(c.Query("end"), 10, 64)
	if err != nil || end <= 0 {
		end = time.Date(year, month, day, 23, 59, 59, 0, now.Location()).Unix() + 1
	}
	if end < start {
		common.ApiErrorT(c, "Invalid fund profit time range")
		return
	}
	profit, err := model.GetFundProfitRange(start, end)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, profit)
}

func GetFundConfig(c *gin.Context) {
	stored := make([]operation_setting.FundCustomUpstream, 0)
	_ = common.Unmarshal([]byte(operation_setting.FundUpstreamCustom), &stored)
	// 凭证不回传浏览器：只返回 key_configured 标记。
	customUpstreams := make([]operation_setting.FundCustomUpstream, 0, len(stored))
	for _, u := range stored {
		configured := strings.TrimSpace(u.Key) != ""
		customUpstreams = append(customUpstreams, operation_setting.FundCustomUpstream{
			Name:          u.Name,
			BaseURL:       u.BaseURL,
			Endpoint:      u.Endpoint,
			KeyConfigured: configured,
		})
	}
	channelCredentials := make(map[string]string)
	_ = common.Unmarshal([]byte(operation_setting.FundChannelCredentials), &channelCredentials)
	configuredChannelCredentials := make(map[int]bool, len(channelCredentials))
	for id, credential := range channelCredentials {
		if _, err := strconv.Atoi(id); err == nil && strings.TrimSpace(credential) != "" {
			parsedID, _ := strconv.Atoi(id)
			configuredChannelCredentials[parsedID] = true
		}
	}
	modelMappings := make(map[string]string)
	_ = common.Unmarshal([]byte(operation_setting.FundUpstreamModelMappings), &modelMappings)
	conversions := make(map[string]operation_setting.FundUpstreamConversion)
	_ = common.Unmarshal([]byte(operation_setting.FundUpstreamConversions), &conversions)
	common.ApiSuccess(c, gin.H{
		"cost_sync":               operation_setting.GetFundCostSyncConfig(),
		"upstream_conversions":    conversions,
		"site_currency_symbol":    operation_setting.GetCurrencySymbol(),
		"site_units_per_credit":   operation_setting.FundSiteUnitsPerCredit(),
		"cost_mode":               operation_setting.FundCostMode,
		"cost_unit_price":         operation_setting.FundCostUnitPrice,
		"cost_ratio":              operation_setting.FundCostRatio,
		"sale_unit_price":         operation_setting.Price,
		"custom_upstreams":        customUpstreams,
		"channel_credentials":     configuredChannelCredentials,
		"upstream_model_mappings": modelMappings,
	})
}

func UpdateFundConfig(c *gin.Context) {
	var input struct {
		CostSync              *operation_setting.FundCostSyncConfig                `json:"cost_sync"`
		CostMode              *string                                              `json:"cost_mode"`
		CostUnitPrice         *float64                                             `json:"cost_unit_price"`
		CostRatio             *float64                                             `json:"cost_ratio"`
		UpstreamConversions   *map[string]operation_setting.FundUpstreamConversion `json:"upstream_conversions"`
		CustomUpstreams       *[]operation_setting.FundCustomUpstream              `json:"custom_upstreams"`
		ChannelCredentials    *map[int]string                                      `json:"channel_credentials"`
		UpstreamModelMappings *map[string]string                                   `json:"upstream_model_mappings"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid fund configuration")
		return
	}
	values := make(map[string]string, 4)
	if input.CostSync != nil {
		encoded, err := common.Marshal(input.CostSync)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		values["FundCostSync"] = string(encoded)
	}
	if input.CostMode != nil {
		values["FundCostMode"] = *input.CostMode
	}
	if input.CostUnitPrice != nil {
		values["FundCostUnitPrice"] = strconv.FormatFloat(*input.CostUnitPrice, 'f', -1, 64)
	}
	if input.CostRatio != nil {
		values["FundCostRatio"] = strconv.FormatFloat(*input.CostRatio, 'f', -1, 64)
	}
	if input.UpstreamConversions != nil {
		encoded, err := common.Marshal(*input.UpstreamConversions)
		if err != nil {
			common.ApiErrorT(c, "Invalid upstream currency conversion")
			return
		}
		values["FundUpstreamConversions"] = string(encoded)
	}
	if input.CustomUpstreams != nil {
		list := *input.CustomUpstreams
		if len(list) > 20 {
			common.ApiErrorT(c, "Invalid fund configuration")
			return
		}
		stored := make([]operation_setting.FundCustomUpstream, 0)
		_ = common.Unmarshal([]byte(operation_setting.FundUpstreamCustom), &stored)
		list = applyFundCustomUpstreamKeyPolicy(stored, list)
		encoded, marshalErr := common.Marshal(list)
		if marshalErr != nil {
			common.ApiErrorT(c, "Invalid fund configuration")
			return
		}
		values["FundUpstreamCustom"] = string(encoded)
	}
	if input.ChannelCredentials != nil {
		stored := make(map[string]string)
		_ = common.Unmarshal([]byte(operation_setting.FundChannelCredentials), &stored)
		for id, key := range *input.ChannelCredentials {
			idKey := strconv.Itoa(id)
			key = strings.TrimSpace(key)
			if key == "" {
				delete(stored, idKey)
			} else {
				stored[idKey] = key
			}
		}
		encoded, err := common.Marshal(stored)
		if err != nil {
			common.ApiErrorT(c, "Invalid fund configuration")
			return
		}
		values["FundChannelCredentials"] = string(encoded)
	}
	if input.UpstreamModelMappings != nil {
		mappings := make(map[string]string, len(*input.UpstreamModelMappings))
		for local, upstream := range *input.UpstreamModelMappings {
			local = strings.TrimSpace(local)
			upstream = strings.TrimSpace(upstream)
			if local != "" && upstream != "" {
				mappings[local] = upstream
			}
		}
		encoded, err := common.Marshal(mappings)
		if err != nil {
			common.ApiErrorT(c, "Invalid upstream model mappings")
			return
		}
		values["FundUpstreamModelMappings"] = string(encoded)
	}
	if len(values) == 0 {
		common.ApiErrorT(c, "Invalid fund configuration")
		return
	}
	if err := model.UpdateOptionsBulk(values); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.config_update", map[string]any{"options": redactFundConfigAudit(values)})
	common.ApiSuccess(c, nil)
}

// applyFundCustomUpstreamKeyPolicy 应用凭证保留规则：读取接口只返回 key_configured，
// 同名同源条目未携带新 Key 时保留已存凭证；clear_key 显式删除；返回的条目不携带
// KeyConfigured/ClearKey 持久化标记。
func applyFundCustomUpstreamKeyPolicy(stored []operation_setting.FundCustomUpstream, list []operation_setting.FundCustomUpstream) []operation_setting.FundCustomUpstream {
	storedKeys := make(map[string]string, len(stored))
	for _, u := range stored {
		if key := strings.TrimSpace(u.Key); key != "" {
			storedKeys[redactKeyLookup(u.Name, u.BaseURL, u.Endpoint)] = key
		}
	}
	for i := range list {
		list[i].Name = strings.TrimSpace(list[i].Name)
		list[i].BaseURL = strings.TrimSpace(list[i].BaseURL)
		list[i].Endpoint = strings.TrimSpace(list[i].Endpoint)
		list[i].Key = strings.TrimSpace(list[i].Key)
		if list[i].Key == "" && !list[i].ClearKey {
			if saved, ok := storedKeys[redactKeyLookup(list[i].Name, list[i].BaseURL, list[i].Endpoint)]; ok {
				list[i].Key = saved
			}
		}
		list[i].ClearKey = false
		list[i].KeyConfigured = false
	}
	return list
}

// redactKeyLookup 以名称+URL 组合定位已存凭证，避免同名不同源的保留错误。
func redactKeyLookup(name, baseURL, endpoint string) string {
	return name + "\x00" + baseURL + "\x00" + endpoint
}

// redactFundConfigAudit 从审计参数副本中移除自定义上游凭证。
func redactFundConfigAudit(values map[string]string) map[string]string {
	copyMap := make(map[string]string, len(values))
	for k, v := range values {
		if k == "FundChannelCredentials" {
			var credentials map[string]string
			if err := common.Unmarshal([]byte(v), &credentials); err == nil {
				configured := make(map[string]bool, len(credentials))
				for id, key := range credentials {
					if strings.TrimSpace(key) != "" {
						configured[id] = true
					}
				}
				if encoded, err := common.Marshal(configured); err == nil {
					copyMap[k] = string(encoded)
					continue
				}
			}
			copyMap[k] = "[redacted]"
			continue
		}
		copyMap[k] = v
	}
	if raw, ok := copyMap["FundUpstreamCustom"]; ok {
		var list []operation_setting.FundCustomUpstream
		if err := common.Unmarshal([]byte(raw), &list); err == nil {
			for i := range list {
				list[i].Key = ""
				list[i].KeyConfigured = true
			}
			if encoded, err := common.Marshal(list); err == nil {
				copyMap["FundUpstreamCustom"] = string(encoded)
			}
		}
	}
	return copyMap
}

func GetFundEntries(c *gin.Context) {
	page := common.GetPageQuery(c)
	items, total, err := model.ListFundEntries(c.Query("entry_type"), page.GetStartIdx(), page.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	page.SetItems(items)
	page.SetTotal(int(total))
	common.ApiSuccess(c, page)
}

func CreateFundEntry(c *gin.Context) {
	var input model.FundEntry
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid fund entry")
		return
	}
	input.OperatorId = c.GetInt("id")
	if err := model.CreateFundEntry(&input); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.entry_create", map[string]any{"id": input.Id, "entry_type": input.EntryType, "amount": input.Amount})
	common.ApiSuccess(c, input)
}

func UpdateFundEntry(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid fund entry")
		return
	}
	var input model.FundEntry
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid fund entry")
		return
	}
	if err := model.UpdateFundEntry(id, &input); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.entry_update", map[string]any{"id": id, "entry_type": input.EntryType, "amount": input.Amount})
	common.ApiSuccess(c, nil)
}

func DeleteFundEntry(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid fund entry")
		return
	}
	if err := model.DeleteFundEntry(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.entry_delete", map[string]any{"id": id})
	common.ApiSuccess(c, nil)
}

func GetFundModelCosts(c *gin.Context) {
	items, err := model.GetAllFundModelCosts()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, items)
}

func CreateFundModelCost(c *gin.Context) {
	var input model.FundModelCost
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	input.Source = model.FundModelCostSourceManual
	if err := model.CreateFundModelCost(&input); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.model_cost_create", map[string]any{"id": input.Id, "model_name": input.ModelName, "price_type": input.PriceType})
	common.ApiSuccess(c, input)
}

func UpdateFundModelCost(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	var input model.FundModelCost
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	if err := model.UpdateFundModelCost(id, &input); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.model_cost_update", map[string]any{"id": id, "model_name": input.ModelName, "price_type": input.PriceType})
	common.ApiSuccess(c, nil)
}

func DeleteFundModelCost(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	if err := model.DeleteFundModelCost(id); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.model_cost_delete", map[string]any{"id": id})
	common.ApiSuccess(c, nil)
}

func DeleteFundModelCosts(c *gin.Context) {
	var input struct {
		IDs []int `json:"ids"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	deleted, err := model.DeleteFundModelCosts(input.IDs)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.model_cost_batch_delete", map[string]any{"ids": input.IDs, "deleted": deleted})
	common.ApiSuccess(c, gin.H{"deleted": deleted})
}

func DeriveFundModelCosts(c *gin.Context) {
	var input struct {
		Upstreams     []model.FundUpstreamRatioData `json:"upstreams"`
		KeepManual    bool                          `json:"keep_manual"`
		Models        []string                      `json:"models"`
		ModelMappings *map[string]string            `json:"model_mappings"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	// 确认式导入：models 非空时只写入勾选的模型。
	onlyModels := make(map[string]struct{}, len(input.Models))
	for _, name := range input.Models {
		onlyModels[name] = struct{}{}
	}
	var updated, keptManual int
	var err error
	if input.ModelMappings == nil {
		updated, keptManual, err = model.DeriveFundModelCostsFromUpstream(input.Upstreams, input.KeepManual, onlyModels)
	} else {
		updated, keptManual, err = model.DeriveFundModelCostsFromUpstreamWithMappings(input.Upstreams, input.KeepManual, onlyModels, fundRequestModelMappings(input.ModelMappings))
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAudit(c, "fund.model_cost_derive", map[string]any{"upstreams": len(input.Upstreams), "models": len(input.Models), "updated": updated, "kept_manual": keptManual, "keep_manual": input.KeepManual})
	common.ApiSuccess(c, gin.H{"updated": updated, "kept_manual": keptManual})
}

// PreviewFundModelCosts 换算上游价格但不落库，返回候选成本行供站长勾选。
func PreviewFundModelCosts(c *gin.Context) {
	var input struct {
		Upstreams     []model.FundUpstreamRatioData `json:"upstreams"`
		ModelMappings *map[string]string            `json:"model_mappings"`
	}
	if err := c.ShouldBindJSON(&input); err != nil {
		common.ApiErrorT(c, "Invalid model cost")
		return
	}
	var preview []model.FundModelCost
	var err error
	// 行内映射未提供时走持久化设置映射；提供（含空 map）时按弹窗提交的
	// 完整合并映射计算，且映射本身不落库。
	if input.ModelMappings == nil {
		preview, err = model.PreviewFundModelCostsFromUpstream(input.Upstreams)
	} else {
		preview, err = model.PreviewFundModelCostsFromUpstreamWithMappings(input.Upstreams, fundRequestModelMappings(input.ModelMappings))
	}
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, preview)
}

// fundRequestModelMappings 提取请求中的可选行内映射：指针为 nil 表示未提供，
// 返回 nil 走持久化设置映射；非 nil（含空 map）表示弹窗提交的完整合并映射，
// 直接使用而不读取设置。映射本身不落库。
func fundRequestModelMappings(mappings *map[string]string) map[string]string {
	if mappings == nil {
		return nil
	}
	cleaned := make(map[string]string, len(*mappings))
	for local, upstream := range *mappings {
		local = strings.TrimSpace(local)
		upstream = strings.TrimSpace(upstream)
		if local != "" && upstream != "" {
			cleaned[local] = upstream
		}
	}
	return cleaned
}
