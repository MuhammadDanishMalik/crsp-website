package pk.crsp.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import pk.crsp.app.AppViewModel
import pk.crsp.app.R
import pk.crsp.app.Screen

@Composable
fun WelcomeScreen(vm: AppViewModel) {
    Surface(Modifier.fillMaxSize()) {
        Column(Modifier.safeDrawingPadding().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.weight(1f))
            Image(painterResource(R.drawable.logo), "CRSP", Modifier.fillMaxWidth(0.6f).height(140.dp))
            Spacer(Modifier.height(16.dp))
            Text("Crispy. Saucy. Ready when you are.", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold, textAlign = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Text("Order ahead and skip the wait, or get it delivered.", color = Muted, textAlign = TextAlign.Center)
            Spacer(Modifier.weight(1f))
            PrimaryButton("Create account") { vm.go(Screen.SignUp) }
            Spacer(Modifier.height(8.dp))
            OutlinedButton({ vm.go(Screen.SignIn) }, Modifier.fillMaxWidth().height(52.dp)) { Text("Sign in") }
            TextButton({ vm.go(Screen.Main) }) { Text("Just look at the menu") }
        }
    }
}

@Composable
private fun Form(title: String, onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) =
    Scaffold(topBar = { TopBar(title, onBack) }) { pad ->
        Column(
            Modifier.padding(pad).consumeWindowInsets(pad).imePadding().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            content = content,
        )
    }

@Composable
private fun Field(value: String, onChange: (String) -> Unit, label: String, type: KeyboardType = KeyboardType.Text) =
    LabelInput(value, onChange, label, secret = type == KeyboardType.Password, keyboardType = type)

@Composable
fun SignUpScreen(vm: AppViewModel) {
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var birthdayStep by rememberSaveable { mutableStateOf(false) }

    if (birthdayStep) {
        BirthdayStep(name.trim(), vm.busy, vm.error, onBack = { vm.error = null; birthdayStep = false }) { birthday ->
            vm.register(name, email, phone, birthday, password)
        }
        return
    }
    Form("Create account", { vm.go(Screen.Welcome) }) {
        Field(name, { name = it }, "Full name")
        Field(email, { email = it }, "Email", KeyboardType.Email)
        Field(phone, { phone = it }, "Phone (03xx xxxxxxx)", KeyboardType.Phone)
        Field(password, { password = it }, "Password (8 or more)", KeyboardType.Password)
        PrimaryButton("Next: your birthday 🎂", enabled = name.isNotBlank() && email.isNotBlank() && phone.isNotBlank() && password.length >= 8) {
            birthdayStep = true
        }
        Text("We email you a code to confirm it is really you.", color = Muted, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
fun VerifyScreen(vm: AppViewModel) {
    var code by rememberSaveable { mutableStateOf("") }
    Form("Check your email", { vm.go(Screen.SignUp) }) {
        Text("Enter the 6-digit code we sent to ${vm.pendingEmail}.")
        vm.devCode?.let { Text("Test mode (no email is sent): your code is $it", color = Red, fontWeight = FontWeight.Bold) }
        Field(code, { code = it.filter(Char::isDigit).take(6) }, "Code", KeyboardType.Number)
        ErrorText(vm.error)
        PrimaryButton("Verify email", busy = vm.busy, enabled = code.length == 6) { vm.verify(code) }
        TextButton({ vm.resend() }, enabled = !vm.busy) { Text("Send a new code") }
    }
}

@Composable
fun SignInScreen(vm: AppViewModel) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    Form("Sign in", { vm.go(Screen.Welcome) }) {
        Field(email, { email = it }, "Email", KeyboardType.Email)
        Field(password, { password = it }, "Password", KeyboardType.Password)
        ErrorText(vm.error)
        PrimaryButton("Sign in", busy = vm.busy, enabled = email.isNotBlank() && password.isNotEmpty()) { vm.signIn(email, password) }
        TextButton({ vm.go(Screen.SignUp) }) { Text("New here? Create an account") }
    }
}
