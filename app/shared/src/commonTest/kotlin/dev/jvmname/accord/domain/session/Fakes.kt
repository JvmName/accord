package dev.jvmname.accord.domain.session

import com.github.michaelbull.result.Err
import com.github.michaelbull.result.Ok
import dev.jvmname.accord.domain.Competitor
import dev.jvmname.accord.domain.MatchManager
import dev.jvmname.accord.domain.nameStr
import dev.jvmname.accord.domain.control.ButtonEvent
import dev.jvmname.accord.domain.control.ButtonPressTracker
import dev.jvmname.accord.domain.control.rounds.MatchConfig
import dev.jvmname.accord.domain.control.rounds.RoundInfo
import dev.jvmname.accord.domain.control.rounds.Timer
import dev.jvmname.accord.network.CompetitorColor
import dev.jvmname.accord.network.MatId
import dev.jvmname.accord.network.Match
import dev.jvmname.accord.network.MatchId
import dev.jvmname.accord.network.NetworkResult
import dev.jvmname.accord.network.Round
import dev.jvmname.accord.network.RoundId
import dev.jvmname.accord.network.RoundResult
import dev.jvmname.accord.network.RoundResultMethod
import dev.jvmname.accord.network.User
import dev.jvmname.accord.network.UserId
import dev.jvmname.accord.network.merge
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.time.Duration
import kotlin.time.Instant

class FakeButtonPressTracker : ButtonPressTracker {
    private val _events = MutableSharedFlow<ButtonEvent>(replay = 0)
    override val buttonEvents: SharedFlow<ButtonEvent> = _events.asSharedFlow()
    override fun recordPress(competitor: Competitor) {}
    override fun recordRelease(competitor: Competitor) {}
    suspend fun emit(event: ButtonEvent) = _events.emit(event)
}

class FakeTimer : Timer {
    private val _flow = MutableStateFlow(Duration.ZERO)
    override val isPaused: Boolean = false
    override val remaining: Duration get() = _flow.value
    override fun start(duration: Duration, interval: Duration): StateFlow<Duration> = _flow.asStateFlow()
    override fun pause() {}
    override fun resume() {}
    override fun cancel() { _flow.value = Duration.ZERO }
    suspend fun tick(remaining: Duration) { _flow.value = remaining }
}

/**
 * In-memory [MatchManager]. Records every call in [calls] and every cache write in [cacheUpdates].
 * Commands answer [respond]: by default the cached match, or an error when there is none.
 */
class FakeMatchManager(initial: Match? = null) : MatchManager {
    private val current = MutableStateFlow(initial)
    val calls = mutableListOf<String>()
    val cacheUpdates = mutableListOf<Match>()
    var respond: (call: String) -> NetworkResult<Match> = { call ->
        current.value?.let { Ok(it) } ?: Err(mapOf("fake" to listOf("no cached match for $call")))
    }

    private fun record(call: String): NetworkResult<Match> {
        calls += call
        return respond(call)
    }

    override fun observeCurrentMatch(): StateFlow<Match?> = current.asStateFlow()

    override fun updateCache(match: Match) {
        cacheUpdates += match
        current.value = current.value?.let { match.merge(it) } ?: match
    }

    override suspend fun createMatch(matCode: String, redCompetitor: String, blueCompetitor: String) = record("createMatch")
    override suspend fun getMatch(matchId: MatchId, useCache: Boolean) = record("getMatch")
    override suspend fun startMatch() = record("startMatch")
    override suspend fun endMatch() = record("endMatch")
    override suspend fun startRound() = record("startRound")
    override suspend fun endRound(matchId: MatchId) = record("endRound")
    override suspend fun patchRoundResult(matchId: MatchId, winner: Competitor?, stoppage: Boolean) = record("patchRoundResult")
    override suspend fun pauseRound(matchId: MatchId) = record("pauseRound")
    override suspend fun resumeRound(matchId: MatchId) = record("resumeRound")
    override suspend fun startRidingTimeVote(matchId: MatchId, competitor: CompetitorColor) = record("startRidingTimeVote")
    override suspend fun endRidingTimeVote(matchId: MatchId, competitor: CompetitorColor) = record("endRidingTimeVote")
}

/** A local match shaped like the one `MainPresenter` builds for solo mode: one open round per round in [config]. */
fun soloTestMatch(config: MatchConfig = MatchConfig.RdojoKombat): Match = Match(
    id = MatchId("localMatchId"),
    creatorId = UserId("me"),
    matId = MatId("localMatId"),
    startedAt = Instant.fromEpochSeconds(0),
    endedAt = null,
    red = User(UserId("red"), Competitor.Orange.nameStr),
    blue = User(UserId("blue"), Competitor.Green.nameStr),
    rounds = config.rounds.filterIsInstance<RoundInfo.Round>().map { round ->
        Round(
            id = RoundId("round_${round.index}"),
            maxDuration = round.duration.inWholeSeconds.toInt(),
            startedAt = Instant.fromEpochSeconds(0),
            endedAt = null,
            score = emptyMap(),
            result = RoundResult(winner = null, method = RoundResultMethod(type = null, value = null)),
        )
    },
)
