package dev.jvmname.accord.ui.join

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateSet
import androidx.compose.ui.util.fastAny
import androidx.compose.ui.util.fastFirstOrNull
import co.touchlab.kermit.Logger
import com.slack.circuit.codegen.annotations.CircuitInject
import com.slack.circuit.runtime.Navigator
import com.slack.circuit.runtime.presenter.Presenter
import dev.jvmname.accord.di.MatchRole
import dev.jvmname.accord.domain.MatManager
import dev.jvmname.accord.domain.codes.EmojiMatCodeUseCase
import dev.jvmname.accord.domain.codes.EmojiString
import dev.jvmname.accord.domain.control.rounds.MatchConfig
import dev.jvmname.accord.network.Role
import dev.jvmname.accord.network.message
import dev.jvmname.accord.ui.onEither
import dev.jvmname.accord.ui.session.judging.JudgeSessionScreen
import dev.jvmname.accord.ui.session.viewer.ViewerScreen
import dev.jvmname.accord.ui.trampoline.TrampolineMatchGraphScreen
import dev.zacsweers.metro.AppScope
import dev.zacsweers.metro.Assisted
import dev.zacsweers.metro.AssistedFactory
import dev.zacsweers.metro.AssistedInject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

@AssistedInject
class JoinMatPresenter(
    @Assisted private val screen: JoinMatScreen,
    @Assisted private val navigator: Navigator,
    private val matManager: MatManager,
    private val scope: CoroutineScope,
    private val emojiMatCodeUseCase: EmojiMatCodeUseCase
) : Presenter<JoinMatState> {
    private companion object {
        /** A mat code is always two emoji. */
        const val CODE_LENGTH = 2
    }

    private val log = Logger.withTag("UI/JoinMat")

    @Composable
    override fun present(): JoinMatState {
        var loading by remember { mutableStateOf(false) }
        var error by remember { mutableStateOf<String?>(null) }
        val emoji = remember { emojiMatCodeUseCase.emoji }
        val selected = rememberSaveable { SnapshotStateSet<String>() }
        return JoinMatState(
            emoji = emoji,
            emojiCode = selected,
            validCode = selected.size == CODE_LENGTH && !loading,
            loading = loading,
            error = error,
        ) {
            when (it) {
                JoinMatEvent.Back -> navigator.pop()
                is JoinMatEvent.OnEmojiToggled -> when {
                    it.emoji in selected -> selected -= it.emoji
                    selected.size < CODE_LENGTH -> selected += it.emoji
                }

                is JoinMatEvent.OnJoinCodeEntered -> {
                    if (loading || selected.size != CODE_LENGTH) return@JoinMatState
                    val emojiCode = EmojiString(selected.toList())
                    scope.launch {
                        loading = true
                        error = null
                        val code = emojiMatCodeUseCase.toStringCode(emojiCode)
                        log.i { "join attempt code=$code" }
                        matManager.joinMat(code, it.name.trim())
                            .onEither(
                                success = { mat ->
                                    val match = mat.currentMatch
                                        ?: mat.upcomingMatches.firstOrNull()
                                        ?: run {
                                            error = "No matches on this mat yet"
                                            log.e { "No matches on this mat ${mat.id} yet" }
                                            return@onEither
                                        }
                                    val currentUserId = matManager.currentUserId()
                                    val isJudge = mat.judges.fastAny { j -> j.id == currentUserId }
                                            || mat.codes.fastFirstOrNull { c -> c.code == code }
                                        ?.role == Role.ADMIN
                                    val role = if (isJudge) MatchRole.JUDGE else MatchRole.VIEWER
                                    val next = when {
                                        isJudge -> TrampolineMatchGraphScreen(
                                            innerRoot = JudgeSessionScreen,
                                            match = match,
                                            matchConfig = MatchConfig.RdojoKombat,
                                            matchRole = MatchRole.JUDGE,
                                        )

                                        else -> TrampolineMatchGraphScreen(
                                            innerRoot = ViewerScreen(mat.id),
                                            match = match,
                                            matchConfig = MatchConfig.RdojoKombat,
                                            matchRole = MatchRole.VIEWER,
                                        )
                                    }
                                    log.i { "joined as $role → navigating to $next" }
                                    navigator.goTo(next)
                                },
                                failure = { apiError ->
                                    error = when {
                                        apiError.containsKey("matCode") -> "Error joining — confirm the correct code"
                                        else -> apiError.message
                                    }.also {
                                        log.w { "join failed: $it" }
                                    }
                                }
                            )
                        loading = false
                    }
                }
            }
        }
    }

    @[AssistedFactory CircuitInject(JoinMatScreen::class, AppScope::class)]
    fun interface Factory {
        operator fun invoke(screen: JoinMatScreen, navigator: Navigator): JoinMatPresenter
    }
}
