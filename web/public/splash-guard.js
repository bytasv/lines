// Hides the boot splash before first paint on the pages it is not for, and gives
// it the right first step — see the comment beside the <script> tag in
// index.html. Served as a file, not inline,
// so the deployed CSP needs no 'unsafe-inline' for scripts.
(function () {
  var splash = document.getElementById('lines-splash');
  if (!splash) return;
  var clerkKey = splash.dataset.clerk || '';
  if (!clerkKey || clerkKey.charAt(0) === '%') {
    // No signing in and no list of machines: the start is three steps long, and
    // this is the first of them (lib/splashSteps.ts).
    var steps = document.getElementById('lines-splash-steps');
    if (steps) steps.dataset.steps = '3';
    var say = function (el, text) {
      if (el) el.textContent = text;
    };
    var said = document.getElementById('lines-splash-said');
    say(said && said.firstElementChild, 'Connecting to your machine…');
    say(document.getElementById('lines-splash-caption'), 'Connecting to your machine…');
    say(document.getElementById('lines-splash-total'), '3');
    return;
  }
  var path = location.pathname;
  // Pages somebody signed in reads as well. Not /sign-in: it sends them straight on
  // to the app, so for them the start begins there.
  var landing = path === '/welcome' || path.indexOf('/join/') === 0;
  var signedIn = /(?:^|; )__client_uat(?:_[^=]*)?=[1-9]/.test(document.cookie);
  if (landing || !signedIn) splash.dataset.state = 'hidden';
})();
