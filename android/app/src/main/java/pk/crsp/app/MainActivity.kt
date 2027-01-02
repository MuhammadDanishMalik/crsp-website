package pk.crsp.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.SystemBarStyle
import android.graphics.Color
import androidx.compose.runtime.Composable
import androidx.lifecycle.viewmodel.compose.viewModel
import pk.crsp.app.ui.*

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val bars = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        enableEdgeToEdge(bars, bars)
        setContent { CrspTheme { App() } }
    }
}

@Composable
private fun App(vm: AppViewModel = viewModel()) {
    BackHandler(enabled = vm.screen !in listOf(Screen.Welcome, Screen.Main) || (vm.screen == Screen.Main && vm.tab != Tab.Home)) {
        when (vm.screen) {
            Screen.Main -> vm.open(Tab.Home)
            Screen.Cart -> vm.go(Screen.Main)
            Screen.Verify -> vm.go(Screen.SignUp)
            else -> vm.go(Screen.Welcome)
        }
    }
    when (vm.screen) {
        Screen.Welcome -> WelcomeScreen(vm)
        Screen.SignIn -> SignInScreen(vm)
        Screen.SignUp -> SignUpScreen(vm)
        Screen.Verify -> VerifyScreen(vm)
        Screen.Main, Screen.Cart -> MainScreen(vm) // the basket is a sheet over the main screen
    }
}
