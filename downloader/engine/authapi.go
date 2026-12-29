package engine

import (
	"encoding/json"
	"net/http"
	"strings"
)

// handleAuth 实现 Go Telegram Core 鉴权 API（M2.1 骨架）。
//
// 路由（均挂载在既有 3090 mux 的 /api/auth/ 子树下，复用 native 登录能力；
// 端口 3091 的独立监听按重构方案 02 §4.1 在 M2.2 拆分）：
//
//	POST /api/auth/start     {userID, accountID, phone, apiId, apiHash} -> 发送验证码
//	POST /api/auth/code      {loginId, code}                            -> 提交验证码
//	POST /api/auth/password  {loginId, password}                        -> 提交两步验证密码
//	POST /api/auth/qr/start  {userID, accountID, apiId, apiHash}        -> 发起二维码登录
//	POST /api/auth/qr/status {loginId}                                  -> 轮询二维码登录状态
//
// 直接复用既有 startNativeLogin / continueNativeLogin / startNativeQRLogin / pollNativeQRLogin，
// 不重复实现 gotd 鉴权流程，避免引入新 bug。
func (a *App) handleAuth(w http.ResponseWriter, r *http.Request) {
	action := strings.TrimPrefix(r.URL.Path, "/api/auth/")
	action = strings.Trim(action, "/")

	switch action {
	case "start":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var in struct {
			UserID    string `json:"userID"`
			AccountID string `json:"accountID"`
			Phone     string `json:"phone"`
			APIID     int    `json:"apiId"`
			APIHash   string `json:"apiHash"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		result, err := a.startNativeLogin(in.UserID, in.AccountID, in.Phone, in.APIID, in.APIHash)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"loginId":          result.LoginID,
			"passwordRequired": result.PasswordRequired,
			"done":             result.Done,
			"account":          publicNativeAccount(result.Account),
		})

	case "code", "password":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var in struct {
			LoginID  string `json:"loginId"`
			Code     string `json:"code"`
			Password string `json:"password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		result, err := a.continueNativeLogin(in.LoginID, action, in.Code, in.Password)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"loginId":          result.LoginID,
			"passwordRequired": result.PasswordRequired,
			"done":             result.Done,
			"account":          publicNativeAccount(result.Account),
		})

	case "qr/start":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var in struct {
			UserID    string `json:"userID"`
			AccountID string `json:"accountID"`
			APIID     int    `json:"apiId"`
			APIHash   string `json:"apiHash"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		result, err := a.startNativeQRLogin(in.UserID, in.AccountID, in.APIID, in.APIHash)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, result)

	case "qr/status":
		var in struct {
			LoginID string `json:"loginId"`
		}
		if r.Method == http.MethodPost {
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
				return
			}
		} else {
			in.LoginID = r.URL.Query().Get("loginId")
		}
		result, err := a.pollNativeQRLogin(in.LoginID)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, result)

	// R2.6.77：扫码登录两步验证——提交云密码（对齐 Telegram Web 官方 QR + 2FA 流程）
	case "qr/password":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var in struct {
			LoginID  string `json:"loginId"`
			Password string `json:"password"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		result, err := a.submitNativeQRPassword(in.LoginID, in.Password)
		// 密码错误等可重试结果也返回 200 + 结构化 payload（前端保持密码输入态），
		// 仅流程级异常（流程不存在/不在密码阶段）返回 500。
		if err != nil && result.LoginID == "" {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		payload := map[string]any{
			"loginId": result.LoginID,
			"done":    result.Done,
		}
		if result.Error != nil {
			payload["status"] = "password-needed"
			payload["error"] = result.Error.Error()
		} else if result.Done {
			payload["status"] = "authorized"
			payload["account"] = publicNativeAccount(result.Account)
		}
		writeJSON(w, http.StatusOK, payload)

	// R2.6.77：放弃本次扫码登录（前端关闭扫码面板时调用）
	case "qr/cancel":
		if r.Method != http.MethodPost {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST required"})
			return
		}
		var in struct {
			LoginID string `json:"loginId"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		if err := a.cancelNativeQRLogin(in.LoginID); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})

	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown auth action: " + action})
	}
}
