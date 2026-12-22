package dev.courtside.score

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    private val desk by viewModels<Desk>()
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(primary = Color(0xFFC1EC76))) {
                Surface(Modifier.fillMaxSize()) { ScoreDesk(desk) }
            }
        }
    }
}

@Composable
private fun ScoreDesk(desk: Desk) {
    var server by rememberSaveable { mutableStateOf("http://10.0.2.2:8080") }
    var home by rememberSaveable { mutableStateOf("") }
    var away by rememberSaveable { mutableStateOf("") }
    var pairing by rememberSaveable { mutableStateOf(false) }
    var code by rememberSaveable { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var confirming by rememberSaveable { mutableStateOf(false) }
    val game = desk.game
    Column(Modifier.fillMaxSize().systemBarsPadding().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Courtside", style = MaterialTheme.typography.headlineLarge)
        Text(desk.status, color = MaterialTheme.colorScheme.primary)
        if (game == null) {
            Text(if (pairing) "Join a game" else "Start a game", style = MaterialTheme.typography.titleLarge)
            Text("Connect once to create the game. You can keep scoring when the connection drops.")
            OutlinedTextField(server, { server = it }, Modifier.fillMaxWidth(), label = { Text("Server URL") }, singleLine = true)
            if (pairing) {
                OutlinedTextField(code, { code = it }, Modifier.fillMaxWidth(), label = { Text("Game code") }, singleLine = true)
                OutlinedTextField(token, { token = it }, Modifier.fillMaxWidth(), label = { Text("Private scorer token") },
                    visualTransformation = androidx.compose.ui.text.input.PasswordVisualTransformation(), singleLine = true)
                Button(onClick = { desk.join(server, code, token) }, enabled = !desk.creating && code.isNotBlank() && token.isNotBlank()) {
                    Text("Join game")
                }
            } else {
            OutlinedTextField(home, { home = it }, Modifier.fillMaxWidth(), label = { Text("Home team") }, singleLine = true)
            OutlinedTextField(away, { away = it }, Modifier.fillMaxWidth(), label = { Text("Away team") }, singleLine = true)
            Button(onClick = { desk.create(server, home, away) }, enabled = !desk.creating && home.isNotBlank() && away.isNotBlank()) {
                Text(if (desk.creating) "Connecting…" else "Create game")
            }
            }
            TextButton(onClick = { pairing = !pairing }, enabled = !desk.creating) {
                Text(if (pairing) "Create a new game" else "Pair with a web scorekeeper")
            }
        } else {
            Text("Game " + game.confirmed.id + " · " + game.outbox.size + " pending")
            for ((team, name) in listOf("home" to game.confirmed.home, "away" to game.confirmed.away)) {
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(name, style = MaterialTheme.typography.titleLarge)
                        Text(game.score(team).toString(), style = MaterialTheme.typography.displayLarge)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            for (points in 1..3) Button(enabled = !game.confirmed.isFinal, onClick = { desk.add(team, points) }) { Text("+" + points) }
                        }
                    }
                }
            }
            OutlinedButton(onClick = { desk.sync() }) { Text("Sync now") }
            TextButton(onClick = { confirming = true }, enabled = game.outbox.isEmpty()) { Text("Leave this game") }
        }
    }
    if (confirming) AlertDialog(onDismissRequest = { confirming = false }, title = { Text("Leave this game?") },
        text = { Text("The server keeps the score. This device will forget its scoring key.") },
        confirmButton = { TextButton(onClick = { desk.finish(); confirming = false }) { Text("Leave") } },
        dismissButton = { TextButton(onClick = { confirming = false }) { Text("Keep scoring") } })
}
