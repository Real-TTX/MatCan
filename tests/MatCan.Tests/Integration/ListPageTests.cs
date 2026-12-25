using System.Net;
using System.Text.RegularExpressions;
using MatCan.Core.Documents;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Tests.Core;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Tests.Integration;

/// <summary>
/// The list pages as a person sees them: "Bilder" with its two tabs, the page of one picture and the design made from it, the two states of a list that shows nothing, the tools of a row, and
/// the choice of the design of a series. Runs when MATCAN_TEST_DB names a server; returns at once otherwise.
/// </summary>
[Collection("app")]
public sealed class ListPageTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    private static byte[] Png() => File.ReadAllBytes(Path.Combine(RepoFiles.WwwRoot(), "img", "icon-192.png"));

    private static string Unique(string prefix) => prefix + Guid.NewGuid().ToString("N")[..8];

    /// <summary>The page body without the menu and the scripts.</summary>
    private static async Task<string> MainAsync(HttpClient client, string url)
    {
        var html = await client.GetStringAsync(url);
        return html[html.IndexOf("<main", StringComparison.Ordinal)..html.IndexOf("</main>", StringComparison.Ordinal)];
    }

    [Fact]
    public async Task Bilder_shows_the_own_pictures_first_and_the_built_in_ones_on_the_second_tab()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        using var client = await SignInAsync(await UserAsync(Role.Designer));

        var empty = await MainAsync(client, "/Assets");
        Assert.Contains("mat-empty--first", empty);
        Assert.Contains("Noch keine Bilder", empty);
        Assert.DoesNotContain("mat-toolbar", empty);
        Assert.DoesNotContain("Deko", empty);

        var older = await As(Role.Designer, biz => AssetLogic.UploadAsync(biz, Unique("aelter-") + ".png", Png(), null));
        var newer = await As(Role.Designer, biz => AssetLogic.UploadAsync(biz, Unique("neuer-") + ".png", Png(), null));
        var mine = await MainAsync(client, "/Assets");
        Assert.DoesNotContain("mat-empty--first", mine);
        Assert.Contains($"/Assets/Edit/{newer.Asset!.Id}\"", mine);
        Assert.True(mine.IndexOf($"/Assets/Edit/{newer.Asset.Id}\"", StringComparison.Ordinal) < mine.IndexOf($"/Assets/Edit/{older.Asset!.Id}\"", StringComparison.Ordinal), "the newest picture is first");
        Assert.DoesNotMatch(">\\s*" + Regex.Escape(newer.Asset.Key) + "\\s*<", mine);
        Assert.Single(Regex.Matches(mine, "class=\"mat-tile dt-tile--contain\" href=\"/Assets/Edit/" + newer.Asset.Id));

        var builtIn = await MainAsync(client, "/Assets?art=mitgeliefert&kategorie=Rahmen");
        Assert.DoesNotContain(newer.Asset.Name, builtIn);
        Assert.Contains("dt-swatch--gold", builtIn);
        Assert.DoesNotContain("deko-rahmen-", Regex.Replace(builtIn, "src=\"[^\"]*\"", ""));
        Assert.DoesNotContain("/Assets/Edit/", builtIn);
        Assert.DoesNotContain("Hochladen", builtIn);

        // a filter that finds nothing is not "nothing yet", and the way back stays on the tab
        var nothing = await MainAsync(client, "/Assets?art=mitgeliefert&q=gibtesnicht");
        Assert.Contains("Nichts gefunden", nothing);
        Assert.Contains("href=\"/Assets?art=mitgeliefert\"><svg", Regex.Replace(nothing, "\\s+<svg", "<svg"));
        Assert.DoesNotContain("mat-empty--first", nothing);
    }

    [Fact]
    public async Task What_others_shared_is_not_among_the_own_pictures_but_what_the_team_has_is()
    {
        if (!Enabled)
        {
            return;
        }

        var team = await TeamAsync(Role.Designer, (Role.Viewer, SpaceRole.Viewer));
        // a picture is shared through its folder
        var folder = await As(Role.Designer, biz => FolderLogic.CreateAsync(biz, null, null, Unique("Geteilt ")));
        var shared = (await As(Role.Designer, biz => AssetLogic.UploadAsync(biz, Unique("geteilt-") + ".png", Png(), null, folderId: folder.Id))).Asset!;
        var ofTeam = (await As(Role.Designer, biz => AssetLogic.UploadAsync(biz, Unique("team-") + ".png", Png(), null, spaceId: team))).Asset!;
        await ShareAsync(Role.Designer, ItemKind.Folder, folder.Id, Role.Viewer);
        await As(Role.Viewer, async biz =>
        {
            Assert.NotNull(await AssetLogic.GetAsync(biz, shared.Id));
            Assert.Equal([ofTeam.Id], await AssetLogic.MineQuery(biz).Select(a => a.Id).ToListAsync());
        });
    }

    [Fact]
    public async Task Somebody_who_may_not_change_a_picture_sees_it_instead_of_a_locked_form()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        var gold = await Db(db => db.Asset.Where(a => a.IsBuiltIn && a.Key.StartsWith("deko-rahmen-") && a.Key.EndsWith("-gold")).OrderBy(a => a.Id).FirstAsync());

        var sent = await client.GetAsync($"/Assets/Edit/{gold.Id}");
        Assert.Equal(HttpStatusCode.Redirect, sent.StatusCode);
        Assert.Equal($"/Assets/{gold.Id}", sent.Headers.Location!.ToString());

        var view = await MainAsync(client, $"/Assets/{gold.Id}");
        Assert.Contains("In neuem Design verwenden", view);
        Assert.Contains("dt-assetcolour is-current", view);
        Assert.DoesNotContain("Input.", view);
        Assert.DoesNotContain("nur ansehen", view);
        Assert.DoesNotContain("/Assets/Edit/", view);

        // the administrator manages what the platform ships: the same view, with the way to the form
        using var admin = await SignInAsync(admins.Ids[0]);
        Assert.Contains($"/Assets/Edit/{gold.Id}\"", await MainAsync(admin, $"/Assets/{gold.Id}"));
        var form = await MainAsync(admin, $"/Assets/Edit/{gold.Id}");
        Assert.True(form.IndexOf("Input.Key", StringComparison.Ordinal) > form.IndexOf("Für Datenlisten", StringComparison.Ordinal), "the key stands at the end, under its heading");
        Assert.True(form.IndexOf("Für Datenlisten", StringComparison.Ordinal) > form.IndexOf("Input.Tags", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/Assets/999999999")).StatusCode);
    }

    [Fact]
    public async Task A_picture_makes_a_design_of_its_proportions_and_a_drawing_stands_in_the_middle_of_a_square()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var photo = (await As(Role.Designer, biz => AssetLogic.UploadAsync(biz, Unique("foto-") + ".png", Png(), null))).Asset!;
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        var token = FormToken(await client.GetStringAsync($"/Assets/{photo.Id}"));
        var response = await client.PostAsync($"/Assets/{photo.Id}?handler=Use", new FormUrlEncodedContent([new("__RequestVerificationToken", token)]));
        var designId = long.Parse(Regex.Match(response.Headers.Location!.ToString(), @"^/Designs/(\d+)/Designer$").Groups[1].Value);
        await As(Role.Designer, async biz =>
        {
            var design = await biz.Db.Design.AsNoTracking().SingleAsync(d => d.Id == designId);
            Assert.Equal((photo.Name, 192d, 192d, "px", await biz.PersonalSpaceIdAsync()), (design.Name, design.Width, design.Height, design.Unit, design.SpaceId!.Value));
            var image = Assert.IsType<ImageElement>(Assert.Single(DocumentValidator.Validate(design.DocumentJson).Document!.Pages[0].Elements));
            Assert.Equal((photo.Key, 0d, 0d, 192d, 192d), (image.Source!.Asset, image.X, image.Y, image.W, image.H));
            Assert.Single(await biz.Db.DesignRevision.Where(r => r.DesignId == designId).ToListAsync());

            var flag = (await AssetLogic.GetByKeyAsync(biz, "flag-de"))!;
            var square = await AssetLogic.NewDesignAsync(biz, flag.Id);
            var stored = await biz.Db.Design.AsNoTracking().SingleAsync(d => d.Id == square.Id);
            Assert.Equal((1080d, 1080d), (stored.Width, stored.Height));
            var centred = Assert.IsType<ImageElement>(DocumentValidator.Validate(stored.DocumentJson).Document!.Pages[0].Elements[0]);
            Assert.Equal((162d, 756d, "contain"), (centred.X, centred.W, centred.Fit));
        });

        // a picture of somebody else is not there
        await Assert.ThrowsAsync<NotFoundException>(() => As(Role.Stranger, biz => AssetLogic.NewDesignAsync(biz, photo.Id)));
    }

    [Fact]
    public async Task An_upload_leads_back_to_the_pictures_also_when_it_was_one()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        var token = FormToken(await client.GetStringAsync("/Assets/Upload"));
        using var form = new MultipartFormDataContent { { new StringContent(token), "__RequestVerificationToken" }, { new StringContent("Uploads"), "Category" } };
        var name = Unique("eins-");
        form.Add(new ByteArrayContent(Png()), "Files", name + ".png");
        var response = await client.PostAsync("/Assets/Upload", form);
        Assert.Equal((HttpStatusCode.Redirect, "/Assets"), (response.StatusCode, response.Headers.Location!.ToString()));
        Assert.Contains("Das Bild ist hochgeladen.", await client.GetStringAsync("/Assets"));
    }

    [Fact]
    public async Task A_list_says_what_to_do_first_or_that_nothing_matches_and_Serien_has_its_tabs()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        foreach (var (url, title, button) in new[] { ("/DataLists", "Noch keine Datenlisten", "/DataLists/Edit"), ("/Outputs", "Noch keine Serienausgaben", "/Outputs/Create") })
        {
            var page = await MainAsync(client, url);
            Assert.Contains("mat-empty--first", page);
            Assert.Contains(title, page);
            Assert.Contains("mat-btn--primary\" href=\"" + button + "\"", page);
            Assert.DoesNotContain("mat-toolbar", page);
            Assert.DoesNotContain("Nichts gefunden", page);
        }

        await As(Role.Designer, biz => DataListLogic.SaveGeneralAsync(biz, null, new DataListLogic.ListInput(Unique("Liste "), null, false)));
        var filtered = await MainAsync(client, "/DataLists?q=gibtesnicht");
        Assert.Contains("mat-toolbar", filtered);
        Assert.Contains("Nichts gefunden", filtered);
        Assert.Contains("Zurücksetzen", filtered);
        Assert.DoesNotContain("mat-empty--first", filtered);

        foreach (var url in new[] { "/DataLists", "/Outputs", "/Sheets" })
        {
            Assert.Contains("aria-current=\"page\"", Regex.Match(await MainAsync(client, url), $"<a[^>]*href=\"{url}\"[^>]*>").Value);
        }
    }

    [Fact]
    public async Task Only_who_may_change_a_font_or_a_sheet_gets_a_pencil_and_the_others_see_a_page_without_a_form()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var own = await As(Role.Designer, biz => SheetLogic.SaveAsync(biz, null, new SheetLogic.SheetInput(Unique("Eigener "), 210, 297, 10, 10, 2, 2, 80, 80, 0, 0, false)));
        var builtIn = await Db(db => db.SheetLayout.OrderBy(s => s.Id).FirstAsync(s => s.IsBuiltIn));
        var font = await Db(db => db.Font.OrderBy(f => f.Family).ThenBy(f => f.Style).ThenBy(f => f.Weight).FirstAsync(f => f.IsBuiltIn));
        using var client = await SignInAsync(await UserAsync(Role.Designer));

        static string Tool(string page, string href) => Regex.Match(page, $"<a[^>]*mat-btn--icon[^>]*href=\"{href}\"[^>]*>").Value;
        var sheets = await MainAsync(client, "/Sheets");
        Assert.Contains("Bearbeiten", Tool(sheets, $"/Sheets/Edit/{own.Id}"));
        Assert.Contains("Ansehen", Tool(sheets, $"/Sheets/Edit/{builtIn.Id}"));
        Assert.DoesNotContain("Bearbeiten", await MainAsync(client, "/Fonts?herkunft=mitgeliefert"));

        foreach (var (url, facts) in new[] { ($"/Sheets/Edit/{builtIn.Id}", "data-sheet-facts"), ($"/Fonts/Edit/{font.Id}", "data-font-facts") })
        {
            var page = await MainAsync(client, url);
            Assert.Contains(facts, page);
            Assert.DoesNotContain("nur ansehen", page);
            Assert.DoesNotContain("readonly", page);
            Assert.DoesNotContain("<form", page);
        }

        using var admin = await SignInAsync(admins.Ids[0]);
        Assert.Contains("Bearbeiten", Tool(await MainAsync(admin, "/Sheets"), $"/Sheets/Edit/{builtIn.Id}"));
        Assert.Contains("<form", await MainAsync(admin, $"/Fonts/Edit/{font.Id}"));
    }

    [Fact]
    public async Task What_a_row_offers_follows_the_access_of_the_person_to_that_row()
    {
        if (!Enabled)
        {
            return;
        }

        // the owner manages both lists; the other person may edit one of them and only look at the second
        var (edit, look) = await As(Role.Designer, async biz => (
            (await DataListLogic.SaveGeneralAsync(biz, null, new DataListLogic.ListInput(Unique("Mitschreiben "), null, false))).Id,
            (await DataListLogic.SaveGeneralAsync(biz, null, new DataListLogic.ListInput(Unique("Ansehen "), null, false))).Id));
        await ShareAsync(Role.Designer, ItemKind.DataList, edit, Role.Viewer, SharePermission.Edit);
        await ShareAsync(Role.Designer, ItemKind.DataList, look, Role.Viewer);
        long[] lists = [edit, look, 999999999];
        await As(Role.Designer, async biz => Assert.Equal([edit, look], (await RowRights.ItemsAsync<DataList>(biz, lists, AccessLevel.Manage)).Order()));
        await As(Role.Viewer, async biz =>
        {
            Assert.Equal([edit], await RowRights.ItemsAsync<DataList>(biz, lists, AccessLevel.Edit));
            Assert.Empty(await RowRights.ItemsAsync<DataList>(biz, lists, AccessLevel.Manage));
        });
        await As(Role.Stranger, async biz => Assert.Empty(await RowRights.ItemsAsync<DataList>(biz, lists, AccessLevel.View)));

        // sheets belong to an area as a whole: the editors of the team change them, a viewer of it does not, and what the platform ships only an administrator does
        var team = await TeamAsync(Role.Designer, (Role.Viewer, SpaceRole.Viewer));
        var ofTeam = await As(Role.Designer, async biz => (await SheetLogic.SaveAsync(biz, null, new SheetLogic.SheetInput(Unique("Team "), 210, 297, 10, 10, 2, 2, 80, 80, 0, 0, false), team)).Id);
        var builtIn = await Db(db => db.SheetLayout.Where(s => s.IsBuiltIn).OrderBy(s => s.Id).Select(s => s.Id).FirstAsync());
        await As(Role.Designer, async biz => Assert.Equal([ofTeam], await RowRights.LibraryAsync<SheetLayout>(biz, [ofTeam, builtIn])));
        await As(Role.Viewer, async biz => Assert.Empty(await RowRights.LibraryAsync<SheetLayout>(biz, [ofTeam, builtIn])));
        await As(Role.Admin, async biz => Assert.Equal([builtIn], await RowRights.LibraryAsync<SheetLayout>(biz, [ofTeam, builtIn])));
    }

    [Fact]
    public async Task The_choices_of_the_filters_name_only_what_the_person_sees()
    {
        if (!Enabled)
        {
            return;
        }

        // the categories of "Meine Bilder" are the ones of the own pictures, never the ones of the pack
        var picture = (await As(Role.Designer, biz => AssetLogic.UploadAsync(biz, Unique("logo-") + ".png", Png(), null))).Asset!;
        await As(Role.Designer, async biz => Assert.Equal([picture.Category], await AssetLogic.MineCategoriesAsync(biz)));
        await As(Role.Viewer, async biz => Assert.Empty(await AssetLogic.MineCategoriesAsync(biz)));

        // every built-in file is in exactly one motif, and a file finds its motif again; a picture of a person is in none
        await As(Role.Viewer, async biz =>
        {
            var files = await AssetLogic.Query(biz).Where(a => a.SpaceId == null).Select(a => a.Id).ToListAsync();
            var motifs = await AssetMotifs.AllAsync(biz);
            Assert.Equal(files.Order(), motifs.SelectMany(m => m.Variants).Select(v => v.Asset.Id).Order());
            Assert.True(motifs.Count < files.Count, "the colours of a drawing are one motif");
            var coloured = motifs.First(m => m.Variants.Count > 1);
            var again = await AssetMotifs.OfAssetAsync(biz, coloured.Variants[^1].Asset);
            Assert.Equal((coloured.Key, coloured.Variants.Count), (again!.Key, again.Variants.Count));
        });
        await As(Role.Designer, async biz => Assert.Null(await AssetMotifs.OfAssetAsync(biz, await AssetLogic.Query(biz).SingleAsync(a => a.Id == picture.Id))));

        // the filter "Design" of the series: the designs they print, not every design, and not the name of one the person may not see
        var (printed, job) = await As(Role.Designer, async biz =>
        {
            var design = await DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign(Unique("Gedruckt "), null, "label-150x100", null, null, null, null));
            await DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign(Unique("Ohne Serie "), null, "label-150x100", null, null, null, null));
            var input = new OutputLogic.OutputInput(Unique("Serie "), design.Id, null, OutputRowSelection.All, [], 1, OutputMode.Single, null, false, OutputScale.Fit, 1, OutputFormat.Print, null, null);
            return (design.Id, (await OutputLogic.SaveAsync(biz, null, input)).Id);
        });
        await As(Role.Designer, async biz => Assert.Equal([printed], (await OutputLogic.UsedDesignsAsync(biz)).Select(d => d.Id)));
        await ShareAsync(Role.Designer, ItemKind.OutputJob, job, Role.Viewer);
        await As(Role.Viewer, async biz => Assert.Empty(await OutputLogic.UsedDesignsAsync(biz)));
    }

    [Fact]
    public async Task A_new_series_offers_the_own_designs_first_and_the_templates_under_their_own_heading()
    {
        if (!Enabled)
        {
            return;
        }

        await As(Role.Designer, async biz =>
        {
            var template = await DesignLogic.Query(biz).Where(d => d.IsTemplate).OrderBy(d => d.Id).Select(d => new { d.Id, d.Name }).FirstAsync();
            var older = await DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign(Unique("Älter "), null, "label-150x100", null, null, null, null));
            var copy = await DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign(template.Name, null, "label-150x100", null, null, null, null));
            var choices = await DesignChoices.ForSeriesAsync(biz);
            Assert.Equal([copy.Id, older.Id], choices.Take(2).Select(c => c.Id).ToArray());
            Assert.All(choices.Take(2), c => Assert.Equal(DesignChoices.Mine, c.Group));
            Assert.All(choices.Skip(2), c => Assert.Equal(DesignChoices.Templates, c.Group));
            Assert.Equal(template.Name, choices[0].Label);
            Assert.StartsWith(template.Name + " · Vorlage", choices.Single(c => c.Id == template.Id).Label);
        });

        // a design shared with somebody stands under its own heading for them
        var shared = await As(Role.Designer, biz => DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign(Unique("Geteilt "), null, "label-150x100", null, null, null, null)));
        await ShareAsync(Role.Designer, ItemKind.Design, shared.Id, Role.Viewer);
        Assert.Equal(DesignChoices.Shared, (await As(Role.Viewer, biz => DesignChoices.ForSeriesAsync(biz))).Single(c => c.Id == shared.Id).Group);

        await using var admins = await RealAdminsAsync();
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        var page = await MainAsync(client, "/Outputs/Create");
        var groups = Regex.Matches(page, "<optgroup label=\"([^\"]+)\"").Select(m => WebUtility.HtmlDecode(m.Groups[1].Value)).ToArray();
        Assert.Equal([DesignChoices.Mine, DesignChoices.Templates], groups);
        Assert.Equal(2, Regex.Matches(page, "</optgroup>").Count);
    }
}
