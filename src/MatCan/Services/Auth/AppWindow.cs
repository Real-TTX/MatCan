using System.Globalization;
using System.Security.Claims;

namespace MatCan.Services.Auth;

/// <summary>
/// The window of a connected program (MatCan for Windows and macOS). It shows the editor with a session of its own (<see cref="SignInService.StartDeviceSessionAsync"/>) through a service on the
/// person's computer, which adds what an embedded browser cannot do by itself (<c>/app/desktop.js</c>). A key can be stolen with a computer: its session therefore never reaches the account, the
/// administration or another device.
/// </summary>
public static class AppWindow
{
    /// <summary>"light" or "dark": the program has a look of its own, whatever is chosen in the account.</summary>
    public const string ThemeHeader = "X-MatCan-Theme";

    public static long? DeviceId(this ClaimsPrincipal user) => long.TryParse(user.FindFirstValue(AppClaims.Device), NumberStyles.None, CultureInfo.InvariantCulture, out var id) ? id : null;

    public static bool IsAppWindow(this HttpContext http) => http.User.DeviceId() is not null;

    public static bool IsClosed(PathString path) => path.StartsWithSegments("/Account") || path.StartsWithSegments("/Admin") || path.StartsWithSegments("/api/admin");
}
