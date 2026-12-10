/* index.js - the landing page: login / sign-up dialog. */
import { auth, request, trackAuth, createUserWithEmailAndPassword, signInWithEmailAndPassword } from "./common.js";

let authMode = "login";
const el = id => document.getElementById(id);

window.openAuth = function (mode = "login") {
  switchAuth(mode);
  el("authModal").classList.add("show");
};
window.closeAuth = function () { el("authModal").classList.remove("show"); };
window.switchAuth = function (mode) {
  authMode = mode;
  const signup = mode === "signup";
  el("loginTab").classList.toggle("active", !signup);
  el("signupTab").classList.toggle("active", signup);
  el("nameField").style.display = signup ? "block" : "none";
  el("roleField").style.display = signup ? "block" : "none";
  el("fullName").required = signup;
  el("modalTitle").textContent = signup ? "Create your account" : "Welcome back";
  el("modalSubtitle").textContent = signup ? "Join the FarmLink community." : "Sign in to continue.";
  el("submitBtn").textContent = signup ? "Create account" : "Log in";
  el("authError").textContent = "";
};

function showToast(message) {
  const t = el("toast");
  t.textContent = message;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2800);
}

const MESSAGES = {
  "auth/email-already-in-use": "This email is already registered.",
  "auth/invalid-email": "Please enter a valid email address.",
  "auth/weak-password": "Password must be at least 6 characters.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/network-request-failed": "Network error. Check your connection."
};

el("authForm").addEventListener("submit", async event => {
  event.preventDefault();
  const button = el("submitBtn"), errorBox = el("authError");
  const email = el("email").value.trim(), password = el("password").value;
  const signup = authMode === "signup";
  errorBox.textContent = "";
  button.disabled = true;
  button.textContent = "Please wait...";

  const flow = (async () => {
    if (signup) {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      try {
        await request("/api/profile/create", { method: "POST", body: { name: el("fullName").value.trim(), role: el("role").value } });
      } catch (e) {
        await cred.user.delete().catch(() => {});   // no half-created account
        throw e;
      }
    } else {
      await signInWithEmailAndPassword(auth, email, password);
      try { await request("/api/profile/me"); }
      catch (e) { await auth.signOut(); throw e; }
    }
  })();
  trackAuth(flow);

  try {
    await flow;
    showToast("Welcome to FarmLink!");
    location.href = "home.html";
  } catch (error) {
    errorBox.textContent = MESSAGES[error.code] || error.message || "Something went wrong.";
  } finally {
    button.disabled = false;
    button.textContent = signup ? "Create account" : "Log in";
  }
});

switchAuth("login");
