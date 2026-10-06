// Supabase sends people to the home page when an app's own return address isn't allowed,
// which happens in development. Hand any sign-in result to the page that explains it.
if (/[?&#](code|access_token|error|error_code)=/.test(location.search + location.hash)) {
  location.replace('/auth/callback' + location.search + location.hash);
}
