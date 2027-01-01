package dev.jvmname.accord.domain.codes

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import co.touchlab.kermit.Logger
import dev.jvmname.accord.network.MatCode
import dev.zacsweers.metro.AppScope
import dev.zacsweers.metro.ContributesBinding
import dev.zacsweers.metro.SingleIn
import kotlinx.serialization.Serializable
import kotlin.jvm.JvmInline

@Stable
interface EmojiMatCodeUseCase {
    val emoji: List<String>
    fun toEmoji(matCode: MatCode): EmojiString
    fun toStringCode(string: EmojiString): String
}

@[JvmInline Serializable Immutable]
value class EmojiString(val emoji: List<String>)

@[SingleIn(AppScope::class) ContributesBinding(AppScope::class)]
class RealEmojiMatCodeUseCase() : EmojiMatCodeUseCase {
    companion object {
        /** Same names and order as server/src/domain/matCode.ts. */
        private val EMOJI_CODES: Map<String, String> = mapOf(
            "banana" to "🍌",
            "whale" to "🐳",
            "octopus" to "🐙",
            "rocket" to "🚀",
            "donut" to "🍩",
            "dice" to "🎲",
        ).withDefault {
            Logger.w { "unknown emoji code: $it" }
            ""
        }
        private val REVERSE_EMOJI_CODES: Map<String, String> =
            EMOJI_CODES.entries.associate { [k, v] -> v to k }

        private val SPLIT = Regex("\\.")
    }

    override val emoji: List<String> = REVERSE_EMOJI_CODES.keys.toList()

    override fun toEmoji(matCode: MatCode): EmojiString {
        return SPLIT.split(matCode.code)
            .map { EMOJI_CODES.getValue(it) }
            .let { EmojiString(it) }
    }

    override fun toStringCode(string: EmojiString): String {
        return string.emoji.joinToString(separator = ".") {
            REVERSE_EMOJI_CODES.getValue(it)
        }
    }
}