package main

import (
	"embed"
	"encoding/json"
	"errors"
	"github.com/gorilla/websocket"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

//go:embed web/*
var assets embed.FS

func respond(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value)
}
func fail(w http.ResponseWriter, err error) {
	code := http.StatusInternalServerError
	switch err {
	case missing:
		code = 404
	case denied:
		code = 403
	case invalid, badEvent:
		code = 400
	case conflict, stale, closedGame:
		code = 409
	default:
		log.Print("store: ", err)
		err = errors.New("Unable to access the game.")
	}
	respond(w, code, map[string]string{"error": err.Error()})
}
func body(w http.ResponseWriter, r *http.Request, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	d.DisallowUnknownFields()
	if d.Decode(v) != nil || d.Decode(new(any)) != io.EOF {
		respond(w, 400, map[string]string{"error": "Invalid JSON request."})
		return false
	}
	return true
}
func handlers(s *Store) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) { respond(w, 200, map[string]string{"status": "ok"}) })
	mux.HandleFunc("POST /api/games", func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Home string `json:"home"`
			Away string `json:"away"`
		}
		if !body(w, r, &input) {
			return
		}
		g, t, err := s.create(input.Home, input.Away)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 201, struct {
			Game
			Token string `json:"token"`
		}{g, t})
	})
	mux.HandleFunc("GET /api/games/{id}", func(w http.ResponseWriter, r *http.Request) {
		g, err := s.get(r.PathValue("id"))
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, g)
	})
	mux.HandleFunc("POST /api/games/{id}/events", func(w http.ResponseWriter, r *http.Request) {
		var event Event
		if !body(w, r, &event) {
			return
		}
		token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer ") {
			token = ""
		}
		g, err := s.score(r.PathValue("id"), token, event)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, g)
	})
	mux.HandleFunc("POST /api/games/{id}/phase", func(w http.ResponseWriter, r *http.Request) {
		var change struct {
			Revision *int  `json:"revision"`
			Final    *bool `json:"final"`
		}
		if !body(w, r, &change) {
			return
		}
		if change.Final == nil || change.Revision == nil || *change.Revision < 0 {
			respond(w, 400, map[string]string{"error": "Provide the current revision and final status."})
			return
		}
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok {
			fail(w, denied)
			return
		}
		game, err := s.setFinal(r.PathValue("id"), token, *change.Revision, *change.Final)
		if err != nil {
			fail(w, err)
			return
		}
		respond(w, 200, game)
	})
	mux.HandleFunc("GET /api/games/{id}/live", func(w http.ResponseWriter, r *http.Request) {
		updates, unsub, err := s.subscribe(r.PathValue("id"))
		if err != nil {
			fail(w, err)
			return
		}
		defer unsub()
		upgrader := websocket.Upgrader{HandshakeTimeout: 5 * time.Second}
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetReadLimit(1024)
		done := make(chan struct{})
		conn.SetReadDeadline(time.Now().Add(time.Minute))
		conn.SetPongHandler(func(string) error { return conn.SetReadDeadline(time.Now().Add(time.Minute)) })
		go func() {
			defer close(done)
			for {
				if _, _, err := conn.ReadMessage(); err != nil {
					return
				}
			}
		}()
		ticker := time.NewTicker(25 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case g := <-updates:
				conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
				if conn.WriteJSON(g) != nil {
					return
				}
			case <-ticker.C:
				if conn.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)) != nil {
					return
				}
			}
		}
	})
	web, _ := fs.Sub(assets, "web")
	mux.Handle("GET /", http.FileServer(http.FS(web)))
	return mux
}
func main() {
	dir := os.Getenv("DATA_DIR")
	if dir == "" {
		dir = "./data"
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	store, err := newStore(dir)
	if err != nil {
		log.Fatal(err)
	}
	server := http.Server{Addr: ":" + port, Handler: handlers(store), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: time.Minute}
	log.Print("Courtside on port ", port)
	log.Fatal(server.ListenAndServe())
}
