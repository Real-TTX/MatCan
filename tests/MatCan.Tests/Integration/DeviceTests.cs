using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services.Auth;
using MatPlatform;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Tests.Integration;

/// <summary>Programs on other devices (docs/APPS-API.md): connecting one, what its key and the session of its window may do, and when both end.</summary>
[Collection("app")]
public sealed class DeviceTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    private const string Api = "/api/apps/v1";

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response) => JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();

    private HttpClient Program(string? key = null)
    {
        var client = Factory.CreateClient(new WebApplicationFactoryClientOptions { AllowAutoRedirect = false, HandleCookies = false });
        if (key is not null)
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
        }

        return client;
    }

    private static Task<HttpResponseMessage> StartAsync(HttpClient program) => program.PostAsJsonAsync(Api + "/device/start", new { client = "matcan-desktop", deviceName = "PC in der Werkstatt" });

    private static async Task<HttpResponseMessage> DecideAsync(HttpClient browser, string code, string what)
    {
        var page = await browser.GetStringAsync($"/Account/Devices?code={code}");
        return await browser.PostAsync(Api + "/device/form", new FormUrlEncodedContent([new("code", code), new("do", what), new("__RequestVerificationToken", FormToken(page))]));
    }

    /// <summary>The whole way: the program starts, the person allows it in the browser, the program fetches its key.</summary>
    private async Task<string> ConnectAsync(HttpClient browser)
    {
        using var program = Program();
        var start = await JsonAsync(await StartAsync(program));
        var allowed = await DecideAsync(browser, start.GetProperty("userCode").GetString()!, "allow");
        Assert.Equal("/Account/Devices?result=allowed", allowed.Headers.Location?.OriginalString);
        var poll = await program.PostAsJsonAsync(Api + "/device/poll", new { deviceCode = start.GetProperty("deviceCode").GetString() });
        Assert.Equal(HttpStatusCode.OK, poll.StatusCode);
        return (await JsonAsync(poll)).GetProperty("token").GetString()!;
    }

    /// <summary>The cookie of the window of a program, as the program keeps it.</summary>
    private static async Task<string> WindowAsync(HttpClient program)
    {
        var response = await program.PostAsync(Api + "/browser", null);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        return response.Headers.GetValues("Set-Cookie").Single(c => c.StartsWith(".MatCan=", StringComparison.Ordinal)).Split(';')[0];
    }

    private static async Task<HttpResponseMessage> WithAsync(HttpClient client, string cookie, string url, HttpMethod? method = null, string? theme = null)
    {
        using var request = new HttpRequestMessage(method ?? HttpMethod.Get, url);
        request.Headers.Add("Cookie", cookie);
        if (theme is not null)
        {
            request.Headers.Add(AppWindow.ThemeHeader, theme);
        }

        return await client.SendAsync(request);
    }

    [Fact]
    public async Task A_program_is_connected_in_the_browser_and_works_until_it_is_disconnected()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        using var browser = await SignInAsync(await UserAsync(Role.Designer));
        using var program = Program();

        // the question, and a refusal
        var refused = await JsonAsync(await StartAsync(program));
        Assert.EndsWith("/Account/Devices?code=" + refused.GetProperty("userCode").GetString(), refused.GetProperty("verificationUrl").GetString());
        var page = await browser.GetStringAsync("/Account/Devices?code=" + refused.GetProperty("userCode").GetString());
        Assert.Contains("Dieses Ger&#xE4;t verbinden?", page);
        Assert.Contains("PC in der Werkstatt", page);
        Assert.Contains("MatCan f&#xFC;r Windows, macOS und Linux", page);
        await DecideAsync(browser, refused.GetProperty("userCode").GetString()!, "refuse");
        Assert.Equal(HttpStatusCode.Forbidden, (await program.PostAsJsonAsync(Api + "/device/poll", new { deviceCode = refused.GetProperty("deviceCode").GetString() })).StatusCode);

        // without a key, with a wrong one, with the cookie of the browser: nobody
        Assert.Equal(HttpStatusCode.Unauthorized, (await program.GetAsync(Api + "/capabilities")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Program("mdk_wrong").GetAsync(Api + "/capabilities")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await browser.GetAsync(Api + "/capabilities")).StatusCode);

        using var app = Program(await ConnectAsync(browser));
        var can = await app.GetFromJsonAsync<JsonElement>(Api + "/capabilities");
        Assert.Equal("MatCan", can.GetProperty("product").GetString());
        Assert.Equal("Designer", can.GetProperty("accountName").GetString());

        // the key is good for this interface only
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.GetAsync("/api/items")).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await app.GetAsync("/Account/Security")).StatusCode);

        // the page lists it and disconnects it
        var list = await browser.GetStringAsync("/Account/Devices");
        Assert.Contains("PC in der Werkstatt", list);
        Assert.Contains("1 Programm arbeitet", await browser.GetStringAsync("/Account/Security"));
        var id = System.Text.RegularExpressions.Regex.Match(list, "data-device=\"(\\d+)\"").Groups[1].Value;
        await browser.PostAsync(Api + "/device/form", new FormUrlEncodedContent([new("id", id), new("do", "disconnect"), new("__RequestVerificationToken", FormToken(list))]));
        Assert.Equal(HttpStatusCode.Unauthorized, (await app.GetAsync(Api + "/capabilities")).StatusCode);

        var logged = await Db(async db => await db.ActivityLog.Where(l => l.EntityType == nameof(UserDevice) && l.EntityId == long.Parse(id)).OrderBy(l => l.Id).Select(l => new { l.Action, l.UserName, l.Summary }).ToListAsync());
        Assert.Equal(["Gerät verbunden", "Gerät getrennt"], logged.Select(l => l.Action));
        Assert.All(logged, l => Assert.Equal(("Designer", "PC in der Werkstatt"), (l.UserName, l.Summary)));
    }

    [Fact]
    public async Task The_window_of_a_program_opens_the_editor_and_nothing_of_the_account()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        using var browser = await SignInAsync(admins.Ids[0]);
        using var app = Program(await ConnectAsync(browser));
        var made = await JsonAsync(await app.PostAsJsonAsync(Api + "/designs", new { format = "business-card" }));
        var design = made.GetProperty("id").GetInt64();
        var cookie = await WindowAsync(app);
        using var window = Program();

        var editor = await WithAsync(window, cookie, $"/Designs/{design}/Designer", theme: "dark");
        Assert.Equal(HttpStatusCode.OK, editor.StatusCode);
        var page = await editor.Content.ReadAsStringAsync();
        Assert.Contains("<script src=\"/app/desktop.js\"></script>", page);
        Assert.Contains("data-theme=\"dark\"", page);
        Assert.Contains("data-origin=\"http://localhost\"", page);
        Assert.Contains("data-sw=\"\"", page);
        // the colours and sizes of the program around it
        Assert.Contains("data-density=\"compact\"", page);
        Assert.DoesNotContain("data-look", page);
        // in the browser of a person none of that is there
        var plain = await browser.GetStringAsync($"/Designs/{design}/Designer");
        Assert.DoesNotContain("/app/desktop", plain);
        Assert.Contains("data-origin=\"\"", plain);
        Assert.DoesNotContain("data-sw=\"\"", plain);
        Assert.Contains("data-look=\"airy\"", plain);
        Assert.DoesNotContain("data-density", plain);

        // an administrator's program, but no administration, no account and no further device
        foreach (var closed in new[] { "/Admin/Users", "/admin/platform", "/Account/Security", "/Account/Devices", "/api/admin/ai/models?provider=OpenAi" })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await WithAsync(window, cookie, closed)).StatusCode);
        }

        var stranger = await JsonAsync(await StartAsync(window));
        using var allow = new HttpRequestMessage(HttpMethod.Post, Api + "/device/form") { Content = new FormUrlEncodedContent([new("code", stranger.GetProperty("userCode").GetString()!), new("do", "allow")]) };
        allow.Headers.Add("Cookie", cookie);
        await window.SendAsync(allow);
        Assert.Equal(HttpStatusCode.Accepted, (await window.PostAsJsonAsync(Api + "/device/poll", new { deviceCode = stranger.GetProperty("deviceCode").GetString() })).StatusCode);

        // the session of the window is no signed-in browser on the page of the account, and a new one ends the old one
        Assert.DoesNotContain("PC in der Werkstatt", await browser.GetStringAsync("/Account/Security"));
        var second = await WindowAsync(app);
        Assert.Equal(HttpStatusCode.Redirect, (await WithAsync(window, cookie, $"/Designs/{design}/Designer")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await WithAsync(window, second, $"/Designs/{design}/Designer")).StatusCode);

        // signing out takes the session with it at once
        Assert.Equal(HttpStatusCode.NoContent, (await app.PostAsync(Api + "/device/logout", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await WithAsync(window, second, $"/Designs/{design}/Designer")).StatusCode);
    }

    [Fact]
    public async Task A_program_ends_with_the_sessions_of_its_person_and_when_the_account_is_switched_off()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var person = await UserAsync(Role.Designer);
        using var browser = await SignInAsync(person);
        using var first = Program(await ConnectAsync(browser));
        var cookie = await WindowAsync(first);

        // "Alle anderen abmelden" keeps this browser and nothing else
        var security = await browser.GetStringAsync("/Account/Security");
        await browser.PostAsync("/Account/Security?handler=EndOthers", new FormUrlEncodedContent([new("__RequestVerificationToken", FormToken(security))]));
        Assert.Equal(HttpStatusCode.Unauthorized, (await first.GetAsync(Api + "/capabilities")).StatusCode);
        Assert.Equal(HttpStatusCode.Redirect, (await WithAsync(Program(), cookie, "/Outputs/Run?design=1")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync("/Account/Security")).StatusCode);

        // switched off: at the next request, whoever did it
        using var second = Program(await ConnectAsync(browser));
        Assert.Equal(HttpStatusCode.OK, (await second.GetAsync(Api + "/capabilities")).StatusCode);
        await Db(async db => await db.User.Where(u => u.Id == person).ExecuteUpdateAsync(set => set.SetProperty(u => u.IsActive, false)));
        Assert.Equal(HttpStatusCode.Unauthorized, (await second.GetAsync(Api + "/capabilities")).StatusCode);
    }

    [Fact]
    public async Task The_interface_lists_makes_and_changes_designs_within_the_rights_of_the_person()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var team = await TeamAsync(Role.Designer, (Role.Viewer, SpaceRole.Viewer));
        using var designer = Program(await ConnectAsync(await SignInAsync(await UserAsync(Role.Designer))));
        using var viewer = Program(await ConnectAsync(await SignInAsync(await UserAsync(Role.Viewer))));

        var places = (await designer.GetFromJsonAsync<JsonElement>(Api + "/places")).GetProperty("places");
        Assert.Equal(["personal", "team"], places.EnumerateArray().Select(p => p.GetProperty("kind").GetString()));
        Assert.True(places[1].GetProperty("canCreate").GetBoolean());
        var seen = (await viewer.GetFromJsonAsync<JsonElement>(Api + "/places")).GetProperty("places");
        Assert.False(seen[1].GetProperty("canCreate").GetBoolean());

        // a copy, and a file that is none
        var own = await JsonAsync(await designer.PostAsync($"{Api}/designs/{await ExportedAsync(designer)}/duplicate", null));
        Assert.EndsWith("(Kopie)", own.GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.BadRequest, (await designer.PostAsync($"{Api}/designs/import", new StringContent("{\"nothing\": true}"))).StatusCode);

        // in the team: the viewer sees it and may not change it
        var folder = await As(Role.Designer, biz => FolderLogic.CreateAsync(biz, team, null, "Aktionen"));
        var exported = await designer.GetByteArrayAsync($"{Api}/designs/{own.GetProperty("id").GetInt64()}/export");
        var import = await designer.PostAsync($"{Api}/designs/import?spaceId={team}&folderId={folder.Id}", new ByteArrayContent(exported));
        Assert.Equal(HttpStatusCode.Created, import.StatusCode);
        var id = (await JsonAsync(import)).GetProperty("id").GetInt64();
        var pixel = Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==");
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsync($"{Api}/designs/{id}/picture", new ByteArrayContent(pixel))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await designer.PostAsync($"{Api}/designs/{id}/picture", new ByteArrayContent([1, 2, 3]))).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await designer.PostAsync($"{Api}/designs/{id}/picture", new ByteArrayContent(pixel))).StatusCode);

        // no area named: the own one, never everything there is
        var mine = (await designer.GetFromJsonAsync<JsonElement>($"{Api}/places")).GetProperty("places")[0].GetProperty("id").GetInt64();
        Assert.All((await designer.GetFromJsonAsync<JsonElement>($"{Api}/designs")).GetProperty("items").EnumerateArray(), row => Assert.Equal(mine, row.GetProperty("spaceId").GetInt64()));

        var top = await viewer.GetFromJsonAsync<JsonElement>($"{Api}/designs?spaceId={team}");
        Assert.Equal("folder", top.GetProperty("items")[0].GetProperty("kind").GetString());
        var inside = await viewer.GetFromJsonAsync<JsonElement>($"{Api}/designs?spaceId={team}&folderId={folder.Id}");
        Assert.Equal("Aktionen", inside.GetProperty("folder").GetProperty("name").GetString());
        Assert.False(inside.GetProperty("folder").GetProperty("canCreate").GetBoolean());
        var item = inside.GetProperty("items")[0];
        Assert.Equal(id, item.GetProperty("id").GetInt64());
        Assert.False(item.GetProperty("canEdit").GetBoolean());
        var picture = await viewer.GetAsync($"{Api}/designs/{id}/picture");
        Assert.Equal("image/png", picture.Content.Headers.ContentType?.MediaType);
        Assert.Equal($"\"{item.GetProperty("picture").GetString()}\"", picture.Headers.ETag?.Tag);
        Assert.Equal(1, (await viewer.GetFromJsonAsync<JsonElement>($"{Api}/designs?spaceId={team}&q=kopie")).GetProperty("total").GetInt32());

        var no = await viewer.PostAsJsonAsync($"{Api}/designs/{id}/rename", new { name = "Meins" });
        Assert.Equal(HttpStatusCode.Forbidden, no.StatusCode);
        Assert.NotEmpty((await JsonAsync(no)).GetProperty("message").GetString()!);
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsJsonAsync($"{Api}/designs/trash", new { ids = new[] { id } })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await viewer.PostAsJsonAsync($"{Api}/designs", new { format = "business-card", spaceId = team })).StatusCode);

        // somebody else's design does not exist
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.GetAsync($"{Api}/designs/{own.GetProperty("id").GetInt64()}/export")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await viewer.GetAsync($"{Api}/designs/{own.GetProperty("id").GetInt64()}/picture")).StatusCode);

        Assert.Equal("Herbst", (await JsonAsync(await designer.PostAsJsonAsync($"{Api}/designs/{id}/rename", new { name = "Herbst" }))).GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.NoContent, (await designer.PostAsJsonAsync($"{Api}/designs/trash", new { ids = new[] { id } })).StatusCode);
        var trash = await designer.GetFromJsonAsync<JsonElement>($"{Api}/designs?scope=trash");
        Assert.Equal("Herbst", trash.GetProperty("items")[0].GetProperty("name").GetString());
        Assert.True(trash.GetProperty("items")[0].TryGetProperty("trashed", out _));
        Assert.Equal(HttpStatusCode.NoContent, (await designer.PostAsJsonAsync($"{Api}/designs/restore", new { ids = new[] { id } })).StatusCode);
        Assert.Equal(1, (await designer.GetFromJsonAsync<JsonElement>($"{Api}/designs?spaceId={team}&folderId={folder.Id}")).GetProperty("total").GetInt32());

        // shared with the viewer: in the list of what others share
        await ShareAsync(Role.Designer, ItemKind.Design, own.GetProperty("id").GetInt64(), Role.Viewer, SharePermission.Edit);
        var shared = (await viewer.GetFromJsonAsync<JsonElement>($"{Api}/designs?scope=shared")).GetProperty("items");
        Assert.Contains(shared.EnumerateArray(), i => i.GetProperty("id").GetInt64() == own.GetProperty("id").GetInt64() && i.GetProperty("canEdit").GetBoolean());
    }

    private static async Task<long> ExportedAsync(HttpClient program)
    {
        var made = await program.PostAsJsonAsync(Api + "/designs", new { width = 105, height = 148, unit = "mm", name = "Sommerfest" });
        Assert.Equal(HttpStatusCode.Created, made.StatusCode);
        return (await JsonAsync(made)).GetProperty("id").GetInt64();
    }
}
