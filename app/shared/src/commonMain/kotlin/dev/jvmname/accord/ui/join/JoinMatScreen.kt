package dev.jvmname.accord.ui.join

import androidx.compose.runtime.Immutable
import com.slack.circuit.runtime.CircuitUiEvent
import com.slack.circuit.runtime.CircuitUiState
import dev.jvmname.accord.network.MatCode
import dev.jvmname.accord.parcel.CommonParcelize
import dev.jvmname.accord.parcel.ParcelableScreen

@CommonParcelize
data class JoinMatScreen(val joinCode: MatCode? = null) : ParcelableScreen

@Immutable
data class JoinMatState(
    val emoji: List<String>,
    val emojiCode: Set<String>,
    val validCode: Boolean,
    val loading: Boolean = false,
    val error: String? = null,
    val eventSink: (JoinMatEvent) -> Unit,
) : CircuitUiState

sealed interface JoinMatEvent : CircuitUiEvent {
    data object Back : JoinMatEvent
    data class OnEmojiToggled(val emoji: String) : JoinMatEvent
    data class OnJoinCodeEntered(val name: String) : JoinMatEvent
}
