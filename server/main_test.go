package main

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func TestDurableIdempotentScores(t *testing.T) {
	dir := t.TempDir()
	s, err := newStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	game, key, err := s.create("Blue", "Green")
	if err != nil {
		t.Fatal(err)
	}
	event := Event{ID: "basket_1", Team: "home", Points: 3}
	if _, err = s.score(game.ID, "wrong", event); err != denied {
		t.Fatalf("unauthorized: %v", err)
	}
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := s.score(game.ID, key, event); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	again, err := newStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	result, err := again.score(game.ID, key, event)
	if err != nil || result.HomeScore != 3 || result.Revision != 1 {
		t.Fatalf("durable score: %+v %v", result, err)
	}
	event.Points = 2
	if _, err := again.score(game.ID, key, event); err != conflict {
		t.Fatalf("reused ID: %v", err)
	}
}

func TestSpectatorSeesScoring(t *testing.T) {
	s, err := newStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(handlers(s))
	defer server.Close()
	resp, err := server.Client().Post(server.URL+"/api/games", "application/json", strings.NewReader(`{"home":"Blue","away":"Green"}`))
	if err != nil {
		t.Fatal(err)
	}
	var created struct {
		Game
		Token string
	}
	if err := json.NewDecoder(resp.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 201 || created.Token == "" {
		t.Fatal("create failed")
	}
	ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/api/games/"+created.ID+"/live", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	ws.SetReadDeadline(time.Now().Add(3 * time.Second))
	var g Game
	if err := ws.ReadJSON(&g); err != nil || g.Revision != 0 {
		t.Fatalf("initial: %v %+v", err, g)
	}
	_, err = s.score(created.ID, created.Token, Event{"away1", "away", 2})
	if err != nil {
		t.Fatal(err)
	}
	if err := ws.ReadJSON(&g); err != nil || g.AwayScore != 2 || g.Revision != 1 {
		t.Fatalf("live: %v %+v", err, g)
	}
}
