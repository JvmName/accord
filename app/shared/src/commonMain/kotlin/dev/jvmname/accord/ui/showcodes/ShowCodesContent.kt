package dev.jvmname.accord.ui.showcodes

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonGroup
import androidx.compose.material3.FilledTonalToggleButton
import androidx.compose.material3.FilledTonalToggleButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButtonSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.util.fastForEachIndexed
import com.slack.circuit.codegen.annotations.CircuitInject
import dev.jvmname.accord.domain.codes.EmojiMatCodeUseCase
import dev.jvmname.accord.domain.codes.EmojiString
import dev.jvmname.accord.domain.codes.RealEmojiMatCodeUseCase
import dev.jvmname.accord.network.User
import dev.jvmname.accord.network.UserId
import dev.jvmname.accord.ui.common.StandardScaffold
import dev.jvmname.accord.ui.theme.AccordTheme
import dev.zacsweers.metro.AppScope

@[Composable CircuitInject(ShowCodesScreen::class, AppScope::class)]
fun ShowCodesContent(
    state: ShowCodesState,
    emc: EmojiMatCodeUseCase,
    modifier: Modifier = Modifier
) {
    StandardScaffold(
        modifier = modifier.fillMaxSize(),
        title = "Join Codes",
        onBackClick = { state.eventSink(ShowCodesEvent.Back) },
    ) { padding ->

        BoxWithConstraints(
            modifier = modifier
                .fillMaxSize()
                .padding(padding),
            contentAlignment = Alignment.TopCenter,
        ) {
            val isTablet = maxWidth >= 600.dp
            val verticalPadding = if (isTablet) 64.dp else 32.dp
            val sectionSpacing = if (isTablet) 64.dp else 16.dp

            Column(
                modifier = Modifier
                    .widthIn(max = 480.dp)
                    .fillMaxWidth()
                    .padding(vertical = verticalPadding, horizontal = 16.dp),
            ) {

                Text(
                    text = "Judge Join Code",
                    style = MaterialTheme.typography.titleLarge,
                )
                Spacer(Modifier.height(sectionSpacing))
                WordCodeRow(code = state.adminCode, emc, isTablet)


                Spacer(Modifier.height(sectionSpacing))

                Text(
                    style = MaterialTheme.typography.titleLarge,
                    text = "Judges joined: ${
                        buildString(8) {
                            val size = state.joinedJudges.size
                            repeat(state.totalJudges) {
                                if (it < size) append("✅") else append("□")
                                append(' ')
                            }
                        }
                    }",
                )

                Spacer(Modifier.height(64.dp))

                if (!state.embedded) {
                    Button(
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { state.eventSink(ShowCodesEvent.Ready) },
                    ) {
                        Text("Ready – Start Session")
                    }
                }
            }
        }
    }
}

@Composable
private fun WordCodeRow(code: EmojiString, emc: EmojiMatCodeUseCase, isTablet: Boolean) {
    if (code.emoji.any { it.isBlank() }) {
        Text("Code unavailable")
        return
    }

    val emoji = code.emoji
    val checked = rememberSaveable { SnapshotStateList(emoji.size) { false } }
    val interactionSources = remember { List(emoji.size) { MutableInteractionSource() } }
    ButtonGroup(
        modifier = Modifier.fillMaxWidth(),
        overflowIndicator = {},
        expandedRatio = .25f,
    ) {
        emoji.fastForEachIndexed { i, emojiWord ->
            customItem(
                buttonGroupContent = {
                    val contentPadding = ButtonDefaults.MediumContentPadding
                    FilledTonalToggleButton(
                        checked = checked[i],
                        onCheckedChange = { checked[i] = it },
                        modifier = Modifier.animateWidth(
                            interactionSource = interactionSources[i],
                            compressionLimit = contentPadding.calculateEndPadding(LayoutDirection.Ltr),
                        ).semantics { role = Role.Checkbox },
                        buttonSize = ToggleButtonSize.Medium,
                        contentPadding = contentPadding,
                        colors = FilledTonalToggleButtonDefaults.colors(),
                        interactionSource = interactionSources[i],
                    ) {
                        Text(
                            text = emojiWord,
                            style = MaterialTheme.typography.displayMedium
                        )
                    }
                },
                menuContent = {}
            )
        }
    }
}


@Preview
@Preview(device = "spec:width=1429dp,height=857dp,dpi=224,isRound=false,orientation=landscape")
@Composable
private fun ShowCodesContentPreview() {
    AccordTheme {
        ShowCodesContent(
            state = ShowCodesState(
                adminCode = EmojiString(listOf("🚀", "🍩")),
                viewerCode = EmojiString(listOf("🚀", "🐳")),
                joinedJudges = listOf(User(UserId("j1"), "Charlie")),
                totalJudges = 3,
                embedded = false,
                eventSink = {},
            ),
            emc = RealEmojiMatCodeUseCase(),
            modifier = Modifier,
        )
    }
}
