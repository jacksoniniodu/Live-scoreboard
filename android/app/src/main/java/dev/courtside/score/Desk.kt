package dev.courtside.score

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

class Desk(app: Application) : AndroidViewModel(app) {
    private val preferences = app.getSharedPreferences("courtside", 0)
    var game by mutableStateOf(preferences.getString("game", null)?.let { Game.from(JSONObject(it)) })
        private set
    var status by mutableStateOf("Ready")
        private set
    var creating by mutableStateOf(false)
        private set
    private var syncing = false

    init {
        viewModelScope.launch {
            while (true) {
                sync()
                delay(5000)
            }
        }
    }

    // Serialize edits on the main thread. Commit the queue and its matching confirmed score together.
    private fun save(next: Game): Boolean {
        if (!preferences.edit().putString("game", next.json().toString()).commit()) {
            status = "Could not save to this device"
            return false
        }
        game = next
        return true
    }

    fun create(server: String, home: String, away: String) {
        if (game != null || creating) return
        creating = true
        viewModelScope.launch {
            try {
                val base = Api.origin(server)
                val reply = withContext(Dispatchers.IO) {
                    Api.request(base + "/api/games", JSONObject().put("home", home.trim()).put("away", away.trim()))
                }
                if (save(Game(base, reply.getString("token"), Snapshot.from(reply), emptyList()))) status = "Live"
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { status = e.message ?: "Could not create game" }
            finally { creating = false }
        }
    }

    fun join(server: String, id: String, token: String) {
        if (game != null || creating) return
        creating = true
        viewModelScope.launch {
            try {
                val base = Api.origin(server)
                val gameId = id.trim().lowercase()
                val key = token.trim()
                require(Regex("[0-9a-f]{16}").matches(gameId)) { "Enter the 16-character game code." }
                require(Regex("[0-9a-fA-F]{64}").matches(key)) { "Enter the full scorer token." }
                val snapshot = withContext(Dispatchers.IO) {
                    Snapshot.from(Api.request(base + "/api/games/" + gameId))
                }
                if (save(Game(base, key, snapshot, emptyList()))) status = "Ready to score"
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { status = e.message ?: "Could not join game" }
            finally { creating = false }
        }
    }

    fun add(team: String, points: Int) {
        val current = game ?: return
        if (current.confirmed.isFinal) return
        if (save(current.copy(outbox = current.outbox + Basket.create(team, points)))) {
            status = "Saved on device"
            sync()
        }
    }

    fun finish() {
        if (game?.outbox?.isNotEmpty() == true) return
        if (preferences.edit().remove("game").commit()) {
            game = null
            status = "Ready"
        }
    }

    fun sync() {
        if (syncing || game == null) return
        syncing = true
        viewModelScope.launch {
            try {
                val initial = game ?: return@launch
                val url = initial.base + "/api/games/" + initial.confirmed.id
                // An idle refresh keeps this display current when a second scorer is active.
                if (initial.outbox.isEmpty() || initial.confirmed.isFinal) {
                    val snapshot = withContext(Dispatchers.IO) { Snapshot.from(Api.request(url)) }
                    val latest = game ?: return@launch
                    if (latest.confirmed.id != initial.confirmed.id) return@launch
                    if (latest.confirmed != snapshot && !save(latest.copy(confirmed = snapshot))) return@launch
                }
                if (game?.confirmed?.isFinal == true) {
                    status = if (game?.outbox?.isEmpty() == true) "Final score" else "Final. Reopen on the web to sync saved baskets."
                    return@launch
                }
                while (true) {
                    val pending = game?.takeIf { it.confirmed.id == initial.confirmed.id }?.outbox?.firstOrNull() ?: break
                    val snapshot = withContext(Dispatchers.IO) {
                        try {
                            Snapshot.from(Api.request(url + "/events", pending.json(), initial.token))
                        } catch (e: Api.HttpError) {
                            if (e.status != 409) throw e
                            val current = Snapshot.from(Api.request(url))
                            if (!current.isFinal) throw e
                            current
                        }
                    }
                    val latest = game ?: return@launch
                    if (latest.confirmed.id != initial.confirmed.id) return@launch
                    if (snapshot.isFinal) {
                        // A second scorer may have ended the game while this device was offline.
                        if (save(latest.copy(confirmed = snapshot))) {
                            status = "Final. Reopen on the web to sync saved baskets."
                        }
                        return@launch
                    }
                    if (!save(latest.acknowledge(pending.id, snapshot))) return@launch
                }
                if (game?.confirmed?.id == initial.confirmed.id) status = "Live"
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                status = (e.message?.takeIf { it.startsWith("Server returned") } ?: "Offline") + " · retrying"
            }
            finally { syncing = false }
        }
    }
}
