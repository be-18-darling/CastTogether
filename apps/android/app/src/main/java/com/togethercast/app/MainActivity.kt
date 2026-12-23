package com.togethercast.app

import android.Manifest
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import org.webrtc.EglBase
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

class MainActivity : ComponentActivity() {
    private val vm: RoomViewModel by viewModels()

    private val projection = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r ->
        val data = r.data
        if (r.resultCode == RESULT_OK && data != null) {
            ShareService.onReady = { vm.startShare(data) }
            ContextCompat.startForegroundService(this, Intent(this, ShareService::class.java))
        }
    }
    private val notifications = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33) notifications.launch(Manifest.permission.POST_NOTIFICATIONS)
        setContent {
            MaterialTheme(colorScheme = lightColorScheme(primary = Color(0xFF4A5DF9), background = Color.White, surface = Color.White)) {
                App(vm) {
                    val mpm = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                    projection.launch(mpm.createScreenCaptureIntent())
                }
            }
        }
    }
}

@Composable
fun App(vm: RoomViewModel, onShare: () -> Unit) {
    Surface(Modifier.fillMaxSize(), color = Color(0xFFFAFAFA)) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("TogetherCast", style = MaterialTheme.typography.titleLarge)
            if (vm.status.isNotEmpty()) Text(vm.status, color = Color(0xFF4A5DF9))
            if (vm.inRoom) Room(vm, onShare) else Lobby(vm)
        }
    }
}

@Composable
fun Lobby(vm: RoomViewModel) {
    var server by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var invite by rememberSaveable { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Щоб приєднатися, вставте повне посилання з ПК. Кімната працює на ПК: дозвольте там локальну мережу й будьте в одній Wi-Fi.")
        OutlinedTextField(value = server, onValueChange = { server = it }, label = { Text("Адреса ПК, напр. http://192.168.1.5:8787") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(value = name, onValueChange = { name = it.take(32) }, label = { Text("Ваше ім’я") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        Button(onClick = { vm.create(server, name.trim()) }, enabled = name.isNotBlank()) { Text("Створити кімнату") }
        OutlinedTextField(value = invite, onValueChange = { invite = it }, label = { Text("Посилання-запрошення з ПК") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedButton(onClick = { vm.join(if (invite.contains("://")) invite.trim().substringBefore('#') else server, name.trim(), invite) }, enabled = name.isNotBlank()) { Text("Приєднатися") }
    }
}

@Composable
fun Room(vm: RoomViewModel, onShare: () -> Unit) {
    var text by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black)) { Video(vm.remote, vm.egl.eglBaseContext) }
        Text("Учасники: ${vm.people}" + if (vm.isHost) " (ви хост)" else "")
        if (vm.nowPlaying.isNotEmpty()) Text("Відео хоста: ${vm.nowPlaying}")
        SelectionContainer { Text("Запрошення: ${vm.invite}") }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (vm.isHost) Button(onClick = { if (vm.sharing) vm.stopShare() else onShare() }) { Text(if (vm.sharing) "Зупинити трансляцію" else "Транслювати екран") }
            OutlinedButton(onClick = { vm.leave() }) { Text("Вийти") }
        }
        LazyColumn(Modifier.weight(1f)) { items(vm.chat) { Text(it) } }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(value = text, onValueChange = { text = it }, singleLine = true, modifier = Modifier.weight(1f), label = { Text("Повідомлення") })
            Button(onClick = { vm.sendChat(text); text = "" }) { Text("OK") }
        }
    }
}

@Composable
fun Video(track: VideoTrack?, egl: EglBase.Context) {
    var view by remember { mutableStateOf<SurfaceViewRenderer?>(null) }
    AndroidView(
        factory = { ctx -> SurfaceViewRenderer(ctx).apply { init(egl, null); setEnableHardwareScaler(true); view = this } },
        onRelease = { it.release() },
        modifier = Modifier.fillMaxSize(),
    )
    DisposableEffect(track, view) {
        val v = view
        if (v != null && track != null) track.addSink(v)
        onDispose { if (v != null) track?.removeSink(v) }
    }
}
