package dev.courtside.score

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class GameTest {
    @Test
    fun restoringSavedGameKeepsOfflineEventIdsAndProjectedScores() {
        val snapshot = Snapshot("game", "Hawks", "Owls", 12, 7)
        val homeBasket = Basket.create("home", 3)
        val awayBasket = Basket.create("away", 2)
        val before = Game("https://courtside.example", "test", snapshot, listOf(homeBasket, awayBasket))
        val restored = Game.from(JSONObject(before.json().toString()))
        assertEquals(before, restored)
        assertEquals(15, restored.score("home"))
        assertEquals(9, restored.score("away"))
        assertEquals(homeBasket.id, restored.outbox.first().id)
    }

    @Test
    fun confirmingOneBasketKeepsOtherPendingPoints() {
        val first = Basket.create("home", 1)
        val second = Basket.create("away", 3)
        val game = Game("https://courtside.example", "test", Snapshot("game", "Home", "Away", 0, 0), listOf(first, second))
        val confirmed = game.acknowledge(first.id, game.confirmed.copy(homeScore = 1))
        assertEquals(listOf(second), confirmed.outbox)
        assertEquals(1, confirmed.score("home"))
        assertEquals(3, confirmed.score("away"))
    }
}
