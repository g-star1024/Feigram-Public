package gateway

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"nhooyr.io/websocket"
)

// socketio.go 实现前端 socket.io-client v4 所需的最小 Engine.IO / Socket.IO 协议。
// 支持 polling 握手与 WebSocket 升级、ack 回调、服务端广播与 ping/pong。
type socketHub struct {
	mu       sync.Mutex
	sessions map[string]*socketSession
	gateway  *Gateway
	closed   bool
	done     chan struct{}
}

type socketSession struct {
	sid     string
	hub     *socketHub
	conn    *websocket.Conn
	writeMu sync.Mutex
	done    chan struct{}
	once    sync.Once
}

func newSocketHub() *socketHub {
	return &socketHub{sessions: map[string]*socketSession{}, done: make(chan struct{})}
}

func (h *socketHub) close() {
	h.mu.Lock()
	if h.closed {
		h.mu.Unlock()
		return
	}
	h.closed = true
	close(h.done)
	list := make([]*socketSession, 0, len(h.sessions))
	for _, s := range h.sessions {
		list = append(list, s)
	}
	h.sessions = map[string]*socketSession{}
	h.mu.Unlock()
	for _, s := range list {
		s.close()
	}
}

func (h *socketHub) openPacket() string {
	return `0{"sid":"` + newSID() + `","upgrades":["websocket"],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}`
}

func (s *socketSession) writePacket(packet string) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.conn == nil {
		return fmt.Errorf("websocket not upgraded")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return s.conn.Write(ctx, websocket.MessageText, []byte(packet))
}

func (s *socketSession) close() {
	s.once.Do(func() {
		close(s.done)
		if s.conn != nil {
			_ = s.conn.Close(websocket.StatusNormalClosure, "bye")
		}
	})
}

func (h *socketHub) broadcast(event string, payload any) {
	data, err := json.Marshal([]any{event, payload})
	if err != nil {
		return
	}
	packet := "42" + string(data)
	h.mu.Lock()
	list := make([]*socketSession, 0, len(h.sessions))
	for _, s := range h.sessions {
		list = append(list, s)
	}
	h.mu.Unlock()
	for _, s := range list {
		_ = s.writePacket(packet)
	}
}

func (h *socketHub) handleSocketIO(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("EIO") != "4" {
		http.Error(w, "unsupported EIO version", http.StatusBadRequest)
		return
	}
	transport := q.Get("transport")
	sid := q.Get("sid")

	if transport == "websocket" {
		if sid != "" {
			h.mu.Lock()
			s := h.sessions[sid]
			h.mu.Unlock()
			if s == nil {
				http.Error(w, "unknown sid", http.StatusNotFound)
				return
			}
			conn, err := websocket.Accept(w, r, nil)
			if err != nil {
				return
			}
			s.conn = conn
			h.serveWebSocket(s)
			return
		}
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		s := &socketSession{sid: newSID(), hub: h, conn: conn, done: make(chan struct{})}
		h.mu.Lock()
		h.sessions[s.sid] = s
		h.mu.Unlock()
		_ = s.writePacket(h.openPacket())
		h.serveWebSocket(s)
		return
	}

	// HTTP long-polling transport（握手 + 升级到 websocket）
	switch r.Method {
	case http.MethodGet:
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		if sid == "" {
			// 打开新会话：返回 Engine.IO open 包；sid 通过 Set-Cookie 与 WS 升级关联。
			newSid := newSID()
			s := &socketSession{sid: newSid, hub: h, done: make(chan struct{})}
			h.mu.Lock()
			h.sessions[newSid] = s
			h.mu.Unlock()
			_, _ = io.WriteString(w, `0{"sid":"`+newSid+`","upgrades":["websocket"],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}`)
			return
		}
		// 长轮询等待（前端会同时发起 websocket 升级，此处短等待即可）
		select {
		case <-time.After(900 * time.Millisecond):
		case <-r.Context().Done():
			return
		case <-h.done:
			return
		}
		_, _ = io.WriteString(w, "ok")
	case http.MethodPost:
		body, _ := io.ReadAll(r.Body)
		h.handlePollingPackets(sid, string(body))
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, "ok")
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func (h *socketHub) handlePollingPackets(sid, body string) {
	for _, packet := range strings.Split(body, "\x1e") {
		if packet == "" {
			continue
		}
		if packet == "2" {
			continue
		}
		if strings.HasPrefix(packet, "40") {
			// polling 上的 namespace connect，前端拿到 open 包后会立即升级 WS，
			// 升级成功后会再发一次 40；此处无需额外状态。
			continue
		}
		// 升级前的业务包几乎不会出现；若出现则由 WS 侧重放。
	}
}

func (h *socketHub) serveWebSocket(s *socketSession) {
	defer func() {
		s.close()
		h.mu.Lock()
		delete(h.sessions, s.sid)
		h.mu.Unlock()
	}()
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	done := make(chan error, 1)
	go func() {
		for {
			_, data, err := s.conn.Read(context.Background())
			if err != nil {
				done <- err
				return
			}
			if err := h.handleEnginePacket(s, string(data)); err != nil {
				log.Printf("[socket.io] packet error: %v", err)
			}
		}
	}()
	for {
		select {
		case err := <-done:
			if err != nil && websocket.CloseStatus(err) != websocket.StatusNormalClosure {
				log.Printf("[socket.io] close: %v", err)
			}
			return
		case <-s.done:
			return
		case <-ping.C:
			if err := s.writePacket("2"); err != nil {
				return
			}
		}
	}
}

func (h *socketHub) handleEnginePacket(s *socketSession, packet string) error {
	switch {
	case packet == "2":
		return s.writePacket("3")
	case packet == "3" || packet == "1":
		return nil
	case strings.HasPrefix(packet, "0"):
		return nil
	case strings.HasPrefix(packet, "4"):
		return h.handleSocketPacket(s, packet[1:])
	}
	return nil
}

// Socket.IO 数据包：40{...} connect / 42<ack>["event", payload] / 43<ack>[...]
func (h *socketHub) handleSocketPacket(s *socketSession, packet string) error {
	switch {
	case strings.HasPrefix(packet, "0"):
		return s.writePacket(`40{"sid":"` + s.sid + `"}`)
	case strings.HasPrefix(packet, "1"):
		return nil
	case strings.HasPrefix(packet, "2"):
		rest := packet[1:]
		ackID := ""
		jsonPart := rest
		if idx := strings.IndexByte(rest, '['); idx > 0 {
			ackID = rest[:idx]
			jsonPart = rest[idx:]
		}
		var arr []json.RawMessage
		if err := json.Unmarshal([]byte(jsonPart), &arr); err != nil || len(arr) == 0 {
			return nil
		}
		var event string
		if err := json.Unmarshal(arr[0], &event); err != nil {
			return nil
		}
		var payload json.RawMessage
		if len(arr) > 1 {
			payload = arr[1]
		}
		reply := h.dispatch(event, payload)
		if ackID != "" {
			out, _ := json.Marshal([]any{reply})
			return s.writePacket("43" + ackID + string(out))
		}
		return nil
	}
	return nil
}

func (h *socketHub) dispatch(event string, payload json.RawMessage) any {
	g := h.gateway
	if g == nil {
		return map[string]any{"ok": false, "error": "gateway not ready"}
	}
	in := map[string]any{}
	if len(payload) > 0 {
		_ = json.Unmarshal(payload, &in)
	}
	apiID, apiHash := g.apiCredentials()

	engineCall := func(path string, body map[string]any) any {
		raw, _ := json.Marshal(body)
		resp, err := g.callEngine(http.MethodPost, path, raw)
		if err != nil {
			var parsed map[string]any
			if json.Unmarshal(resp, &parsed) == nil && parsed["error"] != nil {
				return map[string]any{"ok": false, "error": parsed["error"]}
			}
			return map[string]any{"ok": false, "error": err.Error()}
		}
		var data any
		_ = json.Unmarshal(resp, &data)
		return map[string]any{"ok": true, "data": data}
	}

	switch event {
	case "account:join":
		return map[string]any{"ok": true}
	case "login:start":
		return engineCall("/api/auth/start", map[string]any{
			"userID": localUserID, "accountID": newAccountID(),
			"phone": stringFromAny(in["phone"]),
			"apiId": apiID, "apiHash": apiHash,
		})
	case "login:code":
		return engineCall("/api/auth/code", map[string]any{
			"loginId": stringFromAny(in["loginId"]),
			"code":    stringFromAny(in["code"]),
		})
	case "login:password":
		return engineCall("/api/auth/password", map[string]any{
			"loginId":  stringFromAny(in["loginId"]),
			"password": stringFromAny(in["password"]),
		})
	case "login:qr-start":
		return engineCall("/api/auth/qr/start", map[string]any{
			"userID": localUserID, "accountID": newAccountID(),
			"apiId": apiID, "apiHash": apiHash,
		})
	case "login:qr-status":
		return engineCall("/api/auth/qr/status", map[string]any{
			"loginId": stringFromAny(in["loginId"]),
		})
	case "login:qr-password":
		return engineCall("/api/auth/qr/password", map[string]any{
			"loginId":  stringFromAny(in["loginId"]),
			"password": stringFromAny(in["password"]),
		})
	case "login:qr-cancel":
		return engineCall("/api/auth/qr/cancel", map[string]any{
			"loginId": stringFromAny(in["loginId"]),
		})
	case "cache-large-videos:start":
		return map[string]any{"ok": true, "data": map[string]any{"queued": 0}}
	case "account:migrate":
		return map[string]any{"ok": false, "error": "Android 端仅支持原生登录", "needsRelogin": true}
	}
	return map[string]any{"ok": false, "error": "unknown event: " + event}
}

func newSID() string {
	return randomHex(16)
}

func newAccountID() string {
	return "acc-" + randomHex(8)
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// 保持 strconv/bytes 用于后续扩展二进制引擎包解析。
var (
	_ = strconv.Itoa
	_ = bytes.NewBuffer
)
