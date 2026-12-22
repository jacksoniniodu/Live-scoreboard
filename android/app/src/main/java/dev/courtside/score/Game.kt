package dev.courtside.score

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.util.UUID

data class Snapshot(val id: String, val home: String, val away: String, val homeScore: Int, val awayScore: Int, val isFinal: Boolean = false) {
    fun json() = JSONObject().put("id", id).put("home", home).put("away", away)
        .put("homeScore", homeScore).put("awayScore", awayScore).put("final", isFinal)
    companion object {
        fun from(j: JSONObject) = Snapshot(j.getString("id"), j.getString("home"), j.getString("away"),
            j.getInt("homeScore"), j.getInt("awayScore"), j.optBoolean("final", false))
    }
}

data class Basket(val id: String, val team: String, val points: Int) {
    fun json() = JSONObject().put("id", id).put("team", team).put("points", points)
    companion object {
        fun create(team: String, points: Int) = Basket(UUID.randomUUID().toString(), team, points)
        fun from(j: JSONObject) = Basket(j.getString("id"), j.getString("team"), j.getInt("points"))
    }
}

data class Game(val base: String, val token: String, val confirmed: Snapshot, val outbox: List<Basket>) {
    fun score(team: String): Int {
        val total = if (team == "home") confirmed.homeScore else confirmed.awayScore
        if (confirmed.isFinal) return total
        return total + outbox.filter { it.team == team }.sumOf { it.points }
    }

    fun acknowledge(eventId: String, snapshot: Snapshot) =
        copy(confirmed = snapshot, outbox = outbox.filter { it.id != eventId })

    fun json(): JSONObject {
        val pending = JSONArray()
        outbox.forEach { pending.put(it.json()) }
        return JSONObject().put("base", base).put("token", token).put("confirmed", confirmed.json()).put("outbox", pending)
    }

    companion object {
        fun from(j: JSONObject): Game {
            val pending = j.getJSONArray("outbox")
            return Game(j.getString("base"), j.getString("token"), Snapshot.from(j.getJSONObject("confirmed")),
                List(pending.length()) { Basket.from(pending.getJSONObject(it)) })
        }
    }
}

object Api {
    fun origin(input: String): String {
        val uri = URI(input.trim())
        require(uri.scheme in listOf("http", "https") && uri.host != null && uri.userInfo == null &&
            uri.query == null && uri.fragment == null && uri.path in listOf("", "/")) { "Enter a server URL including https:// or http://." }
        return uri.toString().trimEnd('/')
    }

    class HttpError(val status: Int) : IOException("Server returned HTTP " + status)

    fun request(url: String, body: JSONObject? = null, token: String? = null): JSONObject {
        val http = URI(url).toURL().openConnection() as HttpURLConnection
        try {
            http.instanceFollowRedirects = false
            http.connectTimeout = 5000
            http.readTimeout = 8000
            http.setRequestProperty("Accept", "application/json")
            if (token != null) http.setRequestProperty("Authorization", "Bearer " + token)
            if (body != null) {
                http.requestMethod = "POST"
                http.doOutput = true
                http.setRequestProperty("Content-Type", "application/json")
                http.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            }
            val code = http.responseCode
            if (code !in 200..299) throw HttpError(code)
            return JSONObject(http.inputStream.bufferedReader().use { it.readText() })
        } finally {
            http.disconnect()
        }
    }
}
