package dev.jvmname.accord

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import co.touchlab.kermit.DefaultFormatter
import co.touchlab.kermit.Logger
import co.touchlab.kermit.chunked
import co.touchlab.kermit.platformLogWriter
import com.slack.circuit.backstack.SaveableBackStack
import com.slack.circuit.backstack.rememberSaveableBackStack
import com.slack.circuit.foundation.Circuit
import com.slack.circuit.foundation.CircuitCompositionLocals
import com.slack.circuit.foundation.NavigableCircuitContent
import com.slack.circuit.overlay.ContentWithOverlays
import com.slack.circuit.runtime.Navigator
import com.slack.circuitx.gesturenavigation.GestureNavigationDecorationFactory
import dev.jvmname.accord.ui.main.MainScreen
import dev.jvmname.accord.ui.theme.AccordTheme

@Composable
fun App(circuit: Circuit, onRootPop: () -> Unit) {
    Logger.setLogWriters(platformLogWriter(DefaultFormatter).chunked(4000))
    Logger.i { "We're up!" }
    AccordTheme {
        CircuitCompositionLocals(circuit) {
            // Inside CircuitCompositionLocals: the back stack reads the CircuitSaver from it.
            val backstack = rememberSaveableBackStack(root = MainScreen())
            val navigator = platformNavigator(backstack, onRootPop)
            ContentWithOverlays {
                NavigableCircuitContent(
                    navigator = navigator,
                    backStack = backstack,
                    decoratorFactory = remember { GestureNavigationDecorationFactory() }
                )
            }
        }
    }
}

@Composable
expect fun platformNavigator(backstack: SaveableBackStack, onRootPop: () -> Unit): Navigator