package gateway

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type localSettings struct {
	TelegramAPIID      string `json:"telegramApiId"`
	TelegramAPIHash    string `json:"telegramApiHash"`
	ProxyURL           string `json:"proxyUrl"`
	Theme              string `json:"theme"`
	Lang               string `json:"lang"`
	AutoCache          bool   `json:"autoCache"`
	RateLimitBps       int    `json:"rateLimitBps"`
	Concurrency        int    `json:"concurrency"`
	DownloadDir        string `json:"downloadDir"`
	TelegramAPIIDSet   bool   `json:"telegramApiIdSet"`
	TelegramAPIHashSet bool   `json:"telegramApiHashSet"`
}

func (g *Gateway) settingsPath() string {
	return filepath.Join(g.opts.DataDir, "settings.json")
}

func (g *Gateway) readSettings() localSettings {
	s := localSettings{Theme: "light", Lang: "zh", AutoCache: true, Concurrency: 1, DownloadDir: g.DownloadDir()}
	if raw, err := os.ReadFile(g.settingsPath()); err == nil {
		_ = json.Unmarshal(raw, &s)
	}
	if s.TelegramAPIID == "" && g.opts.BuiltinAPIID > 0 {
		s.TelegramAPIID = strconv.Itoa(g.opts.BuiltinAPIID)
	}
	if s.TelegramAPIHash == "" && g.opts.BuiltinAPIHash != "" {
		s.TelegramAPIHash = g.opts.BuiltinAPIHash
	}
	s.TelegramAPIIDSet = s.TelegramAPIID != ""
	s.TelegramAPIHashSet = s.TelegramAPIHash != ""
	if s.DownloadDir == "" {
		s.DownloadDir = g.DownloadDir()
	}
	return s
}

func (g *Gateway) writeSettings(s localSettings) error {
	s.TelegramAPIIDSet = s.TelegramAPIID != ""
	s.TelegramAPIHashSet = s.TelegramAPIHash != ""
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(g.settingsPath(), data, 0o600)
}

func (g *Gateway) apiCredentials() (int, string) {
	s := g.readSettings()
	id, _ := strconv.Atoi(strings.TrimSpace(s.TelegramAPIID))
	if id == 0 {
		id = g.opts.BuiltinAPIID
	}
	hash := strings.TrimSpace(s.TelegramAPIHash)
	if hash == "" {
		hash = g.opts.BuiltinAPIHash
	}
	return id, hash
}

// forwardEngine 把请求交给共享引擎处理器，保留方法/请求体/二进制响应与 Range 头。
func (g *Gateway) forwardEngine(w http.ResponseWriter, r *http.Request, target string, extra url.Values) {
	q := r.URL.Query()
	if q == nil {
		q = url.Values{}
	}
	if q.Get("userId") == "" {
		q.Set("userId", localUserID)
	}
	for k, values := range extra {
		q[k] = values
	}
	r2 := r.Clone(r.Context())
	r2.URL.Path = target
	r2.URL.RawPath = ""
	r2.URL.RawQuery = q.Encode()
	g.engineHandler.ServeHTTP(w, r2)
}

func localUser() map[string]any {
	return map[string]any{"id": localUserID, "username": "local", "displayName": "Feigram", "isAdmin": true, "role": "admin"}
}

func (g *Gateway) handleAPI(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Path
	switch p {
	case "/api/me", "/api/admin/users":
		if p == "/api/admin/users" {
			writeJSON(w, http.StatusOK, []any{localUser()})
		} else {
			writeJSON(w, http.StatusOK, localUser())
		}
		return
	case "/api/bootstrap/status":
		writeJSON(w, http.StatusOK, map[string]any{"required": false})
		return
	case "/api/login", "/api/bootstrap":
		writeJSON(w, http.StatusOK, map[string]any{"token": "local-android", "user": localUser()})
		return
	case "/api/about":
		writeJSON(w, http.StatusOK, map[string]any{
			"version": g.opts.Version, "name": "Feigram", "platform": "android",
			"official": false, "disclaimer": "非官方 Telegram 客户端",
		})
		return
	case "/api/announcements":
		writeJSON(w, http.StatusOK, []any{})
		return
	case "/api/settings":
		g.handleSettings(w, r)
		return
	case "/api/admin/diagnostics", "/api/admin/cache-speed-diagnostics", "/api/admin/update-check":
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "updateAvailable": false})
		return
	case "/api/admin/diagnostics/logs/clear":
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	case "/api/admin/downloader":
		g.handleAdminDownloader(w, r)
		return
	case "/api/admin/downloader/config":
		g.forwardEngine(w, r, "/api/config", nil)
		return
	case "/api/admin/native-accounts":
		g.forwardEngine(w, r, "/api/native/accounts", nil)
		return
	case "/api/accounts":
		g.handleAccounts(w, r)
		return
	case "/api/chats":
		g.handleChats(w, r)
		return
	case "/api/folders":
		g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(r.URL.Query().Get("account"))+"/folders", nil)
		return
	case "/api/messages":
		g.handleMessages(w, r)
		return
	case "/api/messages/callback":
		g.handleMessageCallback(w, r)
		return
	case "/api/resolve-link":
		g.handleResolveLink(w, r)
		return
	case "/api/downloads", "/api/silent-cache":
		g.handleTaskList(w, r)
		return
	}

	switch {
	case strings.HasPrefix(p, "/api/admin/users/"):
		writeJSON(w, http.StatusOK, localUser())
		return
	case strings.HasPrefix(p, "/api/admin/native-accounts/"):
		g.handleAdminNativeAccount(w, r, strings.TrimPrefix(p, "/api/admin/native-accounts/"))
		return
	case strings.HasPrefix(p, "/api/accounts/") && r.Method == http.MethodDelete:
		account := strings.TrimPrefix(p, "/api/accounts/")
		g.forwardEngine(w, r, "/api/native/accounts/"+url.PathEscape(localUserID)+"/"+url.PathEscape(account), nil)
		return
	case strings.HasPrefix(p, "/api/chats/"):
		g.handleChatSubroute(w, r, strings.TrimPrefix(p, "/api/chats/"))
		return
	case strings.HasPrefix(p, "/api/avatar/"):
		g.handleAvatar(w, r, strings.TrimPrefix(p, "/api/avatar/"))
		return
	case strings.HasPrefix(p, "/api/media/"):
		g.handleMedia(w, r, strings.TrimPrefix(p, "/api/media/"))
		return
	case strings.HasPrefix(p, "/api/silent-cache/"):
		g.handleTaskAction(w, r)
		return
	case strings.HasPrefix(p, "/api/downloads/"):
		g.handleDownloadAction(w, r, strings.TrimPrefix(p, "/api/downloads/"))
		return
	}

	g.forwardEngine(w, r, p, nil)
}

func (g *Gateway) handleSettings(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, g.readSettings())
	case http.MethodPut, http.MethodPost:
		var patch map[string]any
		if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		s := g.readSettings()
		if v, ok := patch["telegramApiId"].(string); ok && strings.TrimSpace(v) != "" {
			s.TelegramAPIID = strings.TrimSpace(v)
		}
		if v, ok := patch["telegramApiHash"].(string); ok && strings.TrimSpace(v) != "" {
			s.TelegramAPIHash = strings.TrimSpace(v)
		}
		if v, ok := patch["proxyUrl"].(string); ok {
			s.ProxyURL = strings.TrimSpace(v)
			body, _ := json.Marshal(map[string]any{"proxyUrl": s.ProxyURL})
			if _, err := g.callEngine(http.MethodPut, "/api/config", body); err != nil {
				log.Printf("[android-gateway] proxy config: %v", err)
			}
		}
		if v, ok := patch["theme"].(string); ok {
			s.Theme = v
		}
		if v, ok := patch["lang"].(string); ok {
			s.Lang = v
		}
		if v, ok := patch["autoCache"].(bool); ok {
			s.AutoCache = v
		}
		if v, ok := patch["downloadDir"].(string); ok && v != "" {
			s.DownloadDir = v
			_ = g.SetDownloadDir(v)
		}
		if err := g.writeSettings(s); err != nil {
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		writeJSON(w, http.StatusOK, g.readSettings())
	default:
		writeError(w, http.StatusMethodNotAllowed, fmt.Errorf("method not allowed"))
	}
}

func (g *Gateway) handleAdminDownloader(w http.ResponseWriter, _ *http.Request) {
	healthRaw, err := g.callEngine(http.MethodGet, "/health", nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	stateRaw, err := g.callEngine(http.MethodGet, "/api/state", nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	var health, state map[string]any
	_ = json.Unmarshal(healthRaw, &health)
	_ = json.Unmarshal(stateRaw, &state)
	state["ok"] = true
	state["url"] = "in-process"
	state["health"] = health
	state["version"] = g.opts.Version
	writeJSON(w, http.StatusOK, state)
}

func (g *Gateway) handleAccounts(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, fmt.Errorf("method not allowed"))
		return
	}
	raw, err := g.callEngine(http.MethodGet, "/api/native/accounts", nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	var natives []map[string]any
	if err := json.Unmarshal(raw, &natives); err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	out := make([]map[string]any, 0, len(natives))
	for _, n := range natives {
		ready, _ := n["ready"].(bool)
		out = append(out, map[string]any{
			"id": n["accountId"], "userId": n["userId"], "phoneNumber": n["phone"],
			"displayName": n["displayName"], "authMode": "native", "needsMigration": false,
			"goReady": ready, "goStatus": n["status"], "connected": ready,
			"status": n["status"], "error": n["error"], "apiSet": n["apiSet"],
			"createdAt": n["createdAt"], "updatedAt": n["updatedAt"],
		})
	}
	writeJSON(w, http.StatusOK, out)
}

func (g *Gateway) handleAdminNativeAccount(w http.ResponseWriter, r *http.Request, rest string) {
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		writeError(w, http.StatusBadRequest, fmt.Errorf("missing accountId"))
		return
	}
	account := url.PathEscape(parts[0])
	action := ""
	if len(parts) > 1 {
		action = parts[1]
	}
	target := "/api/native/accounts/" + url.PathEscape(localUserID) + "/" + account
	if action != "" {
		target += "/" + action
	}
	if action == "start" || action == "qr-start" {
		apiID, apiHash := g.apiCredentials()
		body, err := io.ReadAll(r.Body)
		if err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
		payload := map[string]any{}
		_ = json.Unmarshal(body, &payload)
		if _, ok := payload["apiId"]; !ok {
			payload["apiId"] = apiID
		}
		if _, ok := payload["apiHash"]; !ok {
			payload["apiHash"] = apiHash
		}
		body, _ = json.Marshal(payload)
		r.Body = io.NopCloser(strings.NewReader(string(body)))
		r.ContentLength = int64(len(body))
	}
	g.forwardEngine(w, r, target, nil)
}

func (g *Gateway) handleChats(w http.ResponseWriter, r *http.Request) {
	account := r.URL.Query().Get("account")
	if account == "" {
		writeError(w, http.StatusBadRequest, fmt.Errorf("缺少 account 参数"))
		return
	}
	extra := url.Values{"limit": {"200"}}
	if v := r.URL.Query().Get("query"); v != "" {
		extra.Set("query", v)
	}
	if v := r.URL.Query().Get("includeArchived"); v != "" {
		extra.Set("includeArchived", v)
	}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(account)+"/dialogs", extra)
}

func (g *Gateway) handleChatSubroute(w http.ResponseWriter, r *http.Request, rest string) {
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) < 3 {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid chat path"))
		return
	}
	account, peer, action := parts[0], parts[1], parts[2]
	if action == "cache-large-videos" {
		if r.Method == http.MethodGet {
			writeJSON(w, http.StatusOK, map[string]any{"running": false, "queued": 0, "done": 0})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "queued": 0})
		return
	}
	extra := url.Values{"peer": {peer}}
	q := r.URL.Query()
	for _, k := range []string{"before", "limit", "around"} {
		if v := q.Get(k); v != "" {
			extra.Set(k, v)
		}
	}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(account)+"/"+action, extra)
}

func (g *Gateway) handleMessages(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	account, peer := q.Get("account"), q.Get("peer")
	if account == "" || peer == "" {
		writeError(w, http.StatusBadRequest, fmt.Errorf("缺少 account/peer 参数"))
		return
	}
	extra := url.Values{"peer": {peer}}
	for _, k := range []string{"limit", "before", "around"} {
		if v := q.Get(k); v != "" {
			extra.Set(k, v)
		}
	}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(account)+"/messages", extra)
}

func (g *Gateway) handleMessageCallback(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		Account   string `json:"account"`
		Peer      string `json:"peer"`
		MessageID int    `json:"messageId"`
		Data      string `json:"data"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	body, _ := json.Marshal(map[string]any{"data": payload.Data})
	r.Body = io.NopCloser(strings.NewReader(string(body)))
	extra := url.Values{"peer": {payload.Peer}, "message": {strconv.Itoa(payload.MessageID)}}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(payload.Account)+"/button", extra)
}

func (g *Gateway) handleResolveLink(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		Account string `json:"account"`
		URL     string `json:"url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(payload.Account)+"/resolve", url.Values{"peer": {payload.URL}})
}

func (g *Gateway) handleAvatar(w http.ResponseWriter, r *http.Request, rest string) {
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) < 1 {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid avatar path"))
		return
	}
	peer := "__self"
	if len(parts) > 1 && parts[1] != "" {
		peer = parts[1]
	}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(parts[0])+"/avatar", url.Values{"peer": {peer}})
}

func (g *Gateway) handleMedia(w http.ResponseWriter, r *http.Request, rest string) {
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	if len(parts) < 3 {
		writeError(w, http.StatusBadRequest, fmt.Errorf("invalid media path"))
		return
	}
	account, peer, messageID := parts[0], parts[1], parts[2]
	if len(parts) >= 4 {
		switch parts[3] {
		case "cache":
			g.handleCreateDownloadTask(w, r, account, peer, messageID)
			return
		case "thumbnail":
			g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(account)+"/blob", url.Values{
				"peer": {peer}, "message": {messageID}, "thumb": {"1"},
			})
			return
		}
	}
	g.forwardEngine(w, r, "/api/accounts/"+url.PathEscape(account)+"/blob", url.Values{
		"peer": {peer}, "message": {messageID},
	})
}

// handleCreateDownloadTask 用引擎已有消息/peer 元数据构造原生任务，落盘到 SAF 授权目录。
func (g *Gateway) handleCreateDownloadTask(w http.ResponseWriter, _ *http.Request, account, peer, messageID string) {
	msgID, _ := strconv.Atoi(messageID)
	peerRaw, err := g.callEngine(http.MethodGet, "/api/accounts/"+url.PathEscape(account)+
		"/peer?userId="+url.QueryEscape(localUserID)+"&peer="+url.QueryEscape(peer), nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	var peerInfo map[string]any
	_ = json.Unmarshal(peerRaw, &peerInfo)

	msgRaw, err := g.callEngine(http.MethodGet, "/api/accounts/"+url.PathEscape(account)+
		"/messages?userId="+url.QueryEscape(localUserID)+"&peer="+url.QueryEscape(peer)+
		"&limit=20&around="+url.QueryEscape(messageID), nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	var messages []map[string]any
	_ = json.Unmarshal(msgRaw, &messages)
	var msg map[string]any
	for _, item := range messages {
		if intFromAny(item["id"]) == msgID {
			msg = item
			break
		}
	}
	if msg == nil {
		writeError(w, http.StatusNotFound, fmt.Errorf("这条消息没有可下载媒体"))
		return
	}
	media, _ := msg["media"].(map[string]any)
	doc, _ := msg["document"].(map[string]any)
	contentType := stringFromAny(doc["mimeType"])
	if msg["photo"] != nil {
		contentType = "image/jpeg"
	}
	kind := "file"
	if msg["photo"] != nil || strings.HasPrefix(contentType, "image/") {
		kind = "image"
	} else if strings.HasPrefix(contentType, "video/") {
		kind = "video"
	}
	name := stringFromAny(media["fileName"])
	if name == "" {
		name = stringFromAny(doc["fileName"])
	}
	if name == "" {
		ext := ""
		switch kind {
		case "image":
			ext = ".jpg"
		case "video":
			ext = ".mp4"
		}
		name = fmt.Sprintf("telegram-%s-%s%s", account, messageID, ext)
	}
	name = safeFileName(name)
	root := g.DownloadDir()
	if root == "" {
		root = filepath.Join(g.opts.DataDir, "downloads")
		_ = os.MkdirAll(root, 0o700)
	}
	dir := filepath.Join(root, kind)
	_ = os.MkdirAll(dir, 0o700)
	filePath := filepath.Join(dir, name)
	id := fmt.Sprintf("dl-%s-%s-%s-%s", shortHash(localUserID), shortHash(account), shortHash(peer), messageID)
	task := map[string]any{
		"id": id, "userId": localUserID, "accountId": account, "peerId": peer,
		"messageId": msgID, "fileName": name, "filePath": filePath,
		"partPath": filePath + ".part", "kind": kind, "contentType": contentType,
		"size": mediaSize(msg), "source": "manual", "autoCache": false,
		"transport": "native-mtproto",
		"inlineUrl": fmt.Sprintf("/api/media/%s/%s/%s?inline=1", url.PathEscape(account), url.PathEscape(peer), messageID),
		"nativeFile": map[string]any{
			"peerId": peer, "messageId": msgID, "kind": kind,
			"fileId": stringFromAny(doc["id"]), "accessHash": stringFromAny(doc["accessHash"]),
			"fileReference": stringFromAny(doc["fileReference"]), "photoSize": stringFromAny(doc["photoSize"]),
			"dcId": intFromAny(doc["dcId"]), "size": mediaSize(msg),
			"mimeType": contentType, "fileName": name,
			"updatedAt": time.Now().UTC().Format(time.RFC3339),
		},
		"nativePeer": map[string]any{
			"type": stringFromAny(peerInfo["type"]), "id": stringFromAny(peerInfo["id"]),
			"accessHash": stringFromAny(peerInfo["accessHash"]),
		},
		"order": time.Now().UnixMilli(),
	}
	body, _ := json.Marshal(task)
	raw, err := g.callEngine(http.MethodPost, "/api/tasks", body)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(raw)
}

func (g *Gateway) handleTaskList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, fmt.Errorf("method not allowed"))
		return
	}
	raw, err := g.callEngine(http.MethodGet, "/api/tasks", nil)
	if err != nil {
		writeError(w, http.StatusBadGateway, err)
		return
	}
	var tasks []map[string]any
	_ = json.Unmarshal(raw, &tasks)
	manual, auto := []map[string]any{}, []map[string]any{}
	for _, t := range tasks {
		if stringFromAny(t["userId"]) != localUserID {
			continue
		}
		if t["autoCache"] == true || t["source"] == "auto" {
			auto = append(auto, t)
		} else {
			manual = append(manual, t)
		}
	}
	if strings.HasSuffix(r.URL.Path, "/silent-cache") {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled": true, "rateLimitBps": 0, "concurrency": 1,
			"mode": "conservative", "tasks": auto,
		})
		return
	}
	writeJSON(w, http.StatusOK, manual)
}

func (g *Gateway) handleTaskAction(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/silent-cache/")
	if rest == "control" {
		body, _ := io.ReadAll(r.Body)
		var patch map[string]any
		_ = json.Unmarshal(body, &patch)
		if proxy, ok := patch["proxyUrl"].(string); ok {
			s := g.readSettings()
			s.ProxyURL = proxy
			_ = g.writeSettings(s)
		}
		g.forwardEngine(w, r, "/api/config", nil)
		return
	}
	if rest == "reorder" || rest == "cancel" {
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	if r.Method == http.MethodDelete {
		g.forwardEngine(w, r, "/api/tasks/"+url.PathEscape(rest), nil)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (g *Gateway) handleDownloadAction(w http.ResponseWriter, r *http.Request, rest string) {
	parts := strings.Split(strings.Trim(rest, "/"), "/")
	id := url.PathEscape(parts[0])
	action := ""
	if len(parts) > 1 {
		action = parts[1]
	}
	switch action {
	case "start":
		g.forwardEngine(w, r, "/api/tasks/"+id+"/queue", nil)
	case "cancel":
		g.forwardEngine(w, r, "/api/tasks/"+id+"/cancel", nil)
	case "clear", "":
		g.forwardEngine(w, r, "/api/tasks/"+id, nil)
	default:
		writeError(w, http.StatusNotFound, fmt.Errorf("unknown download action: %s", action))
	}
}

func intFromAny(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case string:
		i, _ := strconv.Atoi(n)
		return i
	}
	return 0
}

func stringFromAny(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	if f, ok := v.(float64); ok {
		return strconv.FormatInt(int64(f), 10)
	}
	return ""
}

func mediaSize(msg map[string]any) int {
	if file, ok := msg["file"].(map[string]any); ok {
		if n := intFromAny(file["size"]); n > 0 {
			return n
		}
	}
	if doc, ok := msg["document"].(map[string]any); ok {
		if n := intFromAny(doc["size"]); n > 0 {
			return n
		}
	}
	if photo, ok := msg["photo"].(map[string]any); ok {
		if sizes, ok := photo["sizes"].([]any); ok {
			max := 0
			for _, s := range sizes {
				if m, ok := s.(map[string]any); ok {
					if n := intFromAny(m["size"]); n > max {
						max = n
					}
				}
			}
			return max
		}
	}
	return 0
}

func safeFileName(name string) string {
	name = strings.TrimSpace(name)
	name = strings.ReplaceAll(name, "/", "_")
	name = strings.ReplaceAll(name, "\\", "_")
	name = strings.ReplaceAll(name, "\x00", "")
	if name == "" || name == "." || name == ".." {
		return "file"
	}
	return name
}

func shortHash(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])[:12]
}
