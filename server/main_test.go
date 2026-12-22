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

func TestFinalScore(t *testing.T) {
	dir := t.TempDir()
	s, _ := newStore(dir)
	g, key, _ := s.create("Owls", "Ravens")
	e := Event{ID: "basket", Team: "away", Points: 3}
	s.score(g.ID, key, e)
	if _, err := s.setFinal(g.ID, "wrong", 1, true); err != denied {
		t.Fatal(err)
	}
	if _, err := s.setFinal(g.ID, key, 0, true); err != stale {
		t.Fatal(err)
	}
	ch, cancel, _ := s.subscribe(g.ID)
	defer cancel()
	<-ch
	if _, err := s.setFinal(g.ID, key, 1, true); err != nil {
		t.Fatal(err)
	}
	select {
	case v := <-ch:
		if !v.Final || v.AwayScore != 3 {
			t.Fatal(v)
		}
	case <-time.After(time.Second):
		t.Fatal("no final")
	}
	restarted, _ := newStore(dir)
	if v, err := restarted.score(g.ID, key, e); err != nil || !v.Final || v.Revision != 2 {
		t.Fatal(v, err)
	}
	e.ID = "extra"
	if _, err := restarted.score(g.ID, key, e); err != closedGame {
		t.Fatal(err)
	}
	if _, err := restarted.setFinal(g.ID, key, 2, false); err != nil {
		t.Fatal(err)
	}
	if v, err := restarted.score(g.ID, key, e); err != nil || v.AwayScore != 6 || v.Final {
		t.Fatal(v, err)
	}
}
