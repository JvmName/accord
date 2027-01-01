package dev.jvmname.accord.ui.session.judging

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import co.touchlab.kermit.Logger
import com.slack.circuit.codegen.annotations.CircuitInject
import com.slack.circuit.runtime.Navigator
import com.slack.circuit.runtime.presenter.Presenter
import dev.jvmname.accord.di.MatchExitSignal
import dev.jvmname.accord.di.MatchScope
import dev.jvmname.accord.domain.Competitor
import dev.jvmname.accord.domain.MatManager
import dev.jvmname.accord.domain.MatchManager
import dev.jvmname.accord.domain.control.rounds.RoundEvent
import dev.jvmname.accord.domain.control.rounds.RoundInfo
import dev.jvmname.accord.domain.session.JudgingSession
import dev.jvmname.accord.domain.session.PausableSession
import dev.jvmname.accord.domain.session.RoundController
import dev.jvmname.accord.domain.session.SoloSession
import dev.jvmname.accord.network.Mat
import dev.jvmname.accord.network.toMatchResult
import dev.jvmname.accord.prefs.Prefs
import dev.jvmname.accord.ui.session.JudgeSessionEvent
import dev.jvmname.accord.ui.session.MatchState
import dev.jvmname.accord.ui.session.rememberMatchActions
import dev.zacsweers.metro.Assisted
import dev.zacsweers.metro.AssistedFactory
import dev.zacsweers.metro.AssistedInject
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

@AssistedInject
class JudgeSessionPresenter(
    @Assisted private val screen: JudgeSessionScreen,
    @Assisted private val navigator: Navigator,
    private val prefs: Prefs,
    private val session: JudgingSession,
    private val matManager: MatManager,
    private val exitSignal: MatchExitSignal,
    private val matchManager: MatchManager,
    private val scope: CoroutineScope,
) : Presenter<JudgeSessionState> {
    @Composable
    override fun present(): JudgeSessionState {
        val mat: Mat? by produceState(null) {
            value = prefs.observeMatInfo().filterNotNull().first()
        }

        val score by remember { session.score }.collectAsState()
        val hapticEvent by remember { session.hapticEvents }.collectAsState(null)
        val audioEvent by remember { session.audioEvents }.collectAsState(null)
        val roundEvent by remember { session.roundEvent }.collectAsState()

        val currentMatch by remember { matchManager.observeCurrentMatch() }.collectAsState(null)
        val matchResult = currentMatch?.endedAt?.let { currentMatch?.toMatchResult() }

        val timerDisplay = roundEvent?.remainingHumanTime() ?: "0:00"
        val roundLabel = when (val round = roundEvent?.round) {
            null -> null
            is RoundInfo.Break -> "Break ${roundEvent!!.roundNumber} of ${roundEvent!!.totalRounds - 1}"
            is RoundInfo.Round -> "Round ${round.index} of ${roundEvent!!.totalRounds}"
        }
        val controlDurations = Competitor.entries.associateWith { competitor ->
            score.controlTimeHumanReadable(competitor)
        }

        val matchState = MatchState(
            score = score,
            roundInfo = roundEvent,
            timerDisplay = timerDisplay,
            roundLabel = roundLabel,
            controlDurations = controlDurations,
            roundScores = emptyMap(),
            audio = audioEvent,
        )

        val roundState = roundEvent?.state
        val isActive =
            roundState == RoundEvent.RoundState.STARTED && roundEvent?.round is RoundInfo.Round
        val isPaused = roundState == RoundEvent.RoundState.PAUSED

        val eventSink: (JudgeSessionEvent) -> Unit = remember {
            // A second Back while the first is leaving the mat is dropped.
            var exitJob: Job? = null
            val sink: (JudgeSessionEvent) -> Unit = { event ->
                Logger.d { "Received event: $event" }
                when (event) {
                    JudgeSessionEvent.Back -> if (exitJob?.isActive != true) exitJob = scope.launch {
                        prefs.getJoinCode()?.let { matManager.leaveMat(it) }
                        exitSignal.requestExitToMain()
                    }

                    is JudgeSessionEvent.ButtonPress -> {
                        Logger.d { "Presenter press ${event.competitor}" }
                        session.recordPress(event.competitor)
                    }

                    is JudgeSessionEvent.ButtonRelease -> {
                        Logger.d { "Presenter release ${event.competitor}" }
                        session.recordRelease(event.competitor)
                    }

                    is JudgeSessionEvent.ManualEdit -> {
                        (session as? RoundController)?.manualEdit(event.competitor, event.action)
                    }

                    JudgeSessionEvent.StartRound -> {
                        (session as? RoundController)?.let { rc ->
                            rc.endRound()
                            rc.startRound()
                        }
                    }

                    JudgeSessionEvent.Pause -> (session as? PausableSession)?.pause()
                    JudgeSessionEvent.Resume -> (session as? PausableSession)?.resume()
                    JudgeSessionEvent.Reset -> TODO()
                    JudgeSessionEvent.EndRound -> {
                        (session as? RoundController)?.endRound()
                    }
                }
            }
            sink
        }

        val isSolo = session is SoloSession
        val actions = rememberMatchActions(
            isActive = isActive,
            isPaused = isPaused,
            hasRound = roundEvent != null,
            onPause = if (isSolo) { { eventSink(JudgeSessionEvent.Pause) } } else null,
            onResume = if (isSolo) { { eventSink(JudgeSessionEvent.Resume) } } else null,
            onStartRound = if (isSolo) { { eventSink(JudgeSessionEvent.StartRound) } } else null,
            onEndRound = if (isSolo) { { eventSink(JudgeSessionEvent.EndRound) } } else null,
            onReset = if (isSolo) { { eventSink(JudgeSessionEvent.Reset) } } else null,
            onManualEdit = if (session is SoloSession && isPaused && score.techFallWin == null) {
                { competitor, action -> eventSink(JudgeSessionEvent.ManualEdit(competitor, action)) }
            } else null,
        )

        return JudgeSessionState(
            matName = mat?.name.orEmpty(),
            matchState = matchState,
            hapticEvent = hapticEvent,
            actions = actions,
            matchResult = matchResult,
            eventSink = eventSink,
        )
    }

    @[AssistedFactory CircuitInject(JudgeSessionScreen::class, MatchScope::class)]
    fun interface Factory {
        operator fun invoke(screen: JudgeSessionScreen, navigator: Navigator): JudgeSessionPresenter
    }
}

