package main

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"unicode/utf8"
)

var (
	missing      = errors.New("Game not found.")
	denied       = errors.New("A valid scorekeeper token is required.")
	conflict     = errors.New("This event ID already has a different score.")
	invalid      = errors.New("Enter two team names of 1–40 characters.")
	stale        = errors.New("The score changed. Review the board and try again.")
	closedGame   = errors.New("Game is final. Reopen it to sync additional baskets.")
	badEvent     = errors.New("Enter an event ID, home or away team, and 1, 2, or 3 points.")
	validGameID  = regexp.MustCompile("^[a-f0-9]{16}$")
	validEventID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,96}$")
)

type Game struct {
	ID        string `json:"id"`
	Home      string `json:"home"`
	Away      string `json:"away"`
	HomeScore int    `json:"homeScore"`
	AwayScore int    `json:"awayScore"`
	Final     bool   `json:"final"`
	Revision  int    `json:"revision"`
}
type Event struct {
	ID     string `json:"id"`
	Team   string `json:"team"`
	Points int    `json:"points"`
}
type gameFile struct {
	Game      Game
	TokenHash [32]byte
	Events    map[string]Event
}
type Store struct {
	dir       string
	mu        sync.Mutex
	listeners map[string]map[chan Game]bool
}

func newStore(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	return &Store{dir: dir, listeners: make(map[string]map[chan Game]bool)}, nil
}
func randomHex(length int) (string, error) {
	bytes := make([]byte, length)
	_, err := rand.Read(bytes)
	return hex.EncodeToString(bytes), err
}
func (s *Store) load(id string) (gameFile, error) {
	var file gameFile
	if !validGameID.MatchString(id) {
		return file, missing
	}
	data, err := os.ReadFile(filepath.Join(s.dir, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return file, missing
	}
	if err != nil {
		return file, err
	}
	err = json.Unmarshal(data, &file)
	return file, err
}
func (s *Store) save(file gameFile) error {
	temp, err := os.CreateTemp(s.dir, ".game-*")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	err = json.NewEncoder(temp).Encode(file)
	if err == nil {
		err = temp.Sync()
	}
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temp.Name(), filepath.Join(s.dir, file.Game.ID+".json"))
}
func (s *Store) create(home, away string) (Game, string, error) {
	home, away = strings.TrimSpace(home), strings.TrimSpace(away)
	if home == "" || away == "" || utf8.RuneCountInString(home) > 40 || utf8.RuneCountInString(away) > 40 {
		return Game{}, "", invalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for {
		id, err := randomHex(8)
		if err != nil {
			return Game{}, "", err
		}
		_, err = s.load(id)
		if err == nil {
			continue
		}
		if err != missing {
			return Game{}, "", err
		}
		token, err := randomHex(32)
		if err != nil {
			return Game{}, "", err
		}
		game := Game{ID: id, Home: home, Away: away}
		return game, token, s.save(gameFile{game, sha256.Sum256([]byte(token)), map[string]Event{}})
	}
}
func (s *Store) get(id string) (Game, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.load(id)
	return f.Game, err
}

func (s *Store) score(id, token string, e Event) (Game, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.load(id)
	if err != nil {
		return Game{}, err
	}
	supplied := sha256.Sum256([]byte(token))
	if subtle.ConstantTimeCompare(f.TokenHash[:], supplied[:]) != 1 {
		return Game{}, denied
	}
	if !validEventID.MatchString(e.ID) || (e.Team != "home" && e.Team != "away") || e.Points < 1 || e.Points > 3 {
		return Game{}, badEvent
	}
	if previous, ok := f.Events[e.ID]; ok {
		if previous != e {
			return Game{}, conflict
		}
		return f.Game, nil
	}
	if f.Game.Final {
		return Game{}, closedGame
	}
	f.Events[e.ID] = e
	if e.Team == "home" {
		f.Game.HomeScore += e.Points
	} else {
		f.Game.AwayScore += e.Points
	}
	return s.broadcast(f)
}
func (s *Store) setFinal(id, token string, revision int, final bool) (Game, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.load(id)
	if err != nil {
		return Game{}, err
	}
	supplied := sha256.Sum256([]byte(token))
	if subtle.ConstantTimeCompare(f.TokenHash[:], supplied[:]) != 1 {
		return Game{}, denied
	}
	if f.Game.Revision != revision {
		return Game{}, stale
	}
	if f.Game.Final == final {
		return f.Game, nil
	}
	f.Game.Final = final
	return s.broadcast(f)
}
func (s *Store) broadcast(f gameFile) (Game, error) {
	id := f.Game.ID
	f.Game.Revision++
	if err := s.save(f); err != nil {
		return Game{}, err
	}
	for ch := range s.listeners[id] {
		select {
		case <-ch:
		default:
		}
		ch <- f.Game
	}
	return f.Game, nil
}
func (s *Store) subscribe(id string) (chan Game, func(), error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	f, err := s.load(id)
	if err != nil {
		return nil, nil, err
	}
	ch := make(chan Game, 1)
	ch <- f.Game
	if s.listeners[id] == nil {
		s.listeners[id] = map[chan Game]bool{}
	}
	s.listeners[id][ch] = true
	return ch, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.listeners[id], ch)
		if len(s.listeners[id]) == 0 {
			delete(s.listeners, id)
		}
	}, nil
}
