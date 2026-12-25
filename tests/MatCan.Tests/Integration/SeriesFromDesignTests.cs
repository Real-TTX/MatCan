using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using MatCan.Core.Data;
using MatCan.Data.Entities;
using MatCan.Logic;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Tests.Integration;

/// <summary>
/// The way from the editor into a series: "Neue Liste" makes a data list with the fields of the design, the page of the list knows the way back, and "Serienausgabe erstellen" opens the form with the design
/// and the list chosen. Runs when MATCAN_TEST_DB names a server; returns at once otherwise.
/// </summary>
[Collection("app")]
public sealed class SeriesFromDesignTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    private static string Unique(string prefix) => prefix + Guid.NewGuid().ToString("N")[..8];

    private const string Fields = """[{"key":"Name","label":"Name des Gastes","type":"text","sample":"Anna"},{"key":"Preis","type":"price","sample":"2.5"},{"key":"Foto","type":"image"}]""";

    /// <summary>The page with its umlauts: a text that comes out of an expression is encoded, one of the markup is not.</summary>
    private static async Task<string> PageAsync(HttpClient client, string url) => WebUtility.HtmlDecode(await client.GetStringAsync(url));

    private async Task<long> DesignAsync(Role who, string name, long? space = null, string fields = Fields)
        => await As(who, async biz =>
        {
            var design = await DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign(name, null, "a4-portrait", null, null, null, null, space, null));
            var doc = JsonNode.Parse((await biz.Db.Design.AsNoTracking().FirstAsync(d => d.Id == design.Id)).DocumentJson)!;
            doc["fields"] = JsonNode.Parse(fields);
            await DesignLogic.SaveDocumentAsync(biz, design.Id, design.Revision, doc.ToJsonString());
            return design.Id;
        });

    [Fact]
    public async Task A_new_list_has_the_fields_of_the_design_as_columns_its_name_and_its_place()
    {
        if (!Enabled)
        {
            return;
        }

        var name = Unique("Tischkarte ");
        var design = await DesignAsync(Role.Designer, name);
        var first = await As(Role.Designer, biz => DataListLogic.CreateForDesignAsync(biz, design));
        Assert.Equal(name, first.Name);
        Assert.Equal(["Name", "Preis", "Foto"], DataListLogic.ColumnsOf(first).Select(c => c.Key));
        Assert.Equal(["Name des Gastes", "Preis", "Foto"], DataListLogic.ColumnsOf(first).Select(c => c.Label));
        Assert.Equal(["text", "price", "image"], DataListLogic.ColumnsOf(first).Select(c => c.Type));
        Assert.Equal(await As(Role.Designer, biz => biz.PersonalSpaceIdAsync()), first.SpaceId);
        // a second one can be told apart
        Assert.Equal(name + " 2", (await As(Role.Designer, biz => DataListLogic.CreateForDesignAsync(biz, design))).Name);

        var plain = await DesignAsync(Role.Designer, Unique("Ohne Felder "), fields: "[]");
        Assert.Contains("noch keine Felder", (await Assert.ThrowsAsync<BizException>(() => As(Role.Designer, biz => DataListLogic.CreateForDesignAsync(biz, plain)))).Message);
        Assert.Contains("keine Felder", (await Assert.ThrowsAsync<BizException>(() => As(Role.Designer, biz => DataListLogic.AddColumnsFromDesignAsync(biz, first.Id, plain)))).Message);
    }

    [Fact]
    public async Task The_list_stands_next_to_the_design_for_who_may_write_there_and_in_the_own_area_for_everybody_else()
    {
        if (!Enabled)
        {
            return;
        }

        var team = await TeamAsync(Role.Designer, (Role.Viewer, SpaceRole.Viewer));
        var design = await DesignAsync(Role.Designer, Unique("Im Team "), team);
        Assert.Equal(team, (await As(Role.Designer, biz => DataListLogic.CreateForDesignAsync(biz, design))).SpaceId);
        var own = await As(Role.Viewer, biz => DataListLogic.CreateForDesignAsync(biz, design));
        Assert.Equal(await As(Role.Viewer, biz => biz.PersonalSpaceIdAsync()), own.SpaceId);
        Assert.Null(own.FolderId);

        // a private design is "not there" for others, shared with "Kann bearbeiten" the list is still their own
        var secret = await DesignAsync(Role.Designer, Unique("Privat "));
        await Assert.ThrowsAsync<NotFoundException>(() => As(Role.Viewer, biz => DataListLogic.CreateForDesignAsync(biz, secret)));
        await ShareAsync(Role.Designer, ItemKind.Design, secret, Role.Viewer, SharePermission.Edit);
        Assert.Equal(own.SpaceId, (await As(Role.Viewer, biz => DataListLogic.CreateForDesignAsync(biz, secret))).SpaceId);

        // a template belongs to nobody: the list is the person's
        var template = await Db(db => db.Design.Where(d => d.SpaceId == null && d.IsTemplate && EF.Functions.JsonExists(d.DocumentJson, "fields")).OrderBy(d => d.Id).Select(d => new { d.Id, d.DocumentJson }).ToListAsync());
        var withFields = template.First(t => JsonDocument.Parse(t.DocumentJson).RootElement.GetProperty("fields").GetArrayLength() > 0);
        Assert.Equal(own.SpaceId, (await As(Role.Viewer, biz => DataListLogic.CreateForDesignAsync(biz, withFields.Id))).SpaceId);
    }

    [Fact]
    public async Task The_button_of_the_editor_opens_the_rows_and_the_page_of_the_list_leads_back_until_it_is_left()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var design = await DesignAsync(Role.Designer, Unique("Namensschild "));
        using var client = await SignInAsync(await UserAsync(Role.Designer));
        var made = JsonDocument.Parse(await (await ApiPostAsync(client, $"/api/designs/{design}/new-datalist", new { })).Content.ReadAsStringAsync()).RootElement;
        var url = made.GetProperty("url").GetString()!;
        var id = made.GetProperty("id").GetInt64();
        Assert.Equal($"/DataLists/Edit/{id}?tab=rows&design={design}", url);

        var page = await PageAsync(client, url);
        // in the header bar (a phone shows only the word "Design" of it, the label says it all) and below the rows
        Assert.Matches($"href=\"/Designs/{design}/Designer\" aria-label=\"Zurück zum Design\" data-back-to-design", page);
        Assert.Matches($"href=\"/Designs/{design}/Designer\">.*?<span>Zurück zum Design</span>", page);
        // the design it came from is chosen in "Spalten aus einem Design übernehmen"
        Assert.Matches($"<option value=\"{design}\" selected>", page);

        // every form of the page takes the way back along
        Assert.All(Regex.Matches(page, "<form class=\"mat-form\".*?</form>", RegexOptions.Singleline), f => Assert.Contains($"name=\"design\" value=\"{design}\"", f.Value));
        using var form = new FormUrlEncodedContent([new("__RequestVerificationToken", FormToken(page)), new("Input.Name", "Gäste"), new("design", design.ToString())]);
        var saved = await client.PostAsync($"/DataLists/Edit/{id}?handler=General", form);
        Assert.Equal(HttpStatusCode.Redirect, saved.StatusCode);
        Assert.Contains($"design={design}", saved.Headers.Location!.ToString());

        // opened from the lists there is no such button, and an address that names somebody else's design has none either
        Assert.DoesNotContain("Zurück zum Design", await PageAsync(client, $"/DataLists/Edit/{id}?tab=rows"));
        var foreign = await DesignAsync(Role.Viewer, Unique("Fremd "));
        Assert.DoesNotContain("Zurück zum Design", await PageAsync(client, $"/DataLists/Edit/{id}?tab=rows&design={foreign}"));
        Assert.Equal(HttpStatusCode.NotFound, (await ApiPostAsync(client, $"/api/designs/{foreign}/new-datalist", new { })).StatusCode);
    }

    [Fact]
    public async Task A_new_series_has_the_design_and_the_list_of_the_editor_and_only_a_list_the_person_may_see()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var design = await DesignAsync(Role.Designer, Unique("Urkunde "));
        var list = await As(Role.Designer, biz => DataListLogic.CreateForDesignAsync(biz, design));
        var foreign = await As(Role.Viewer, biz => DataListLogic.SaveGeneralAsync(biz, null, new DataListLogic.ListInput(Unique("Fremde Liste "), null, false)));
        using var client = await SignInAsync(await UserAsync(Role.Designer));

        var page = await PageAsync(client, $"/Outputs/Create?designId={design}&listId={list.Id}");
        Assert.Matches($"<option value=\"{design}\" selected>", page);
        Assert.Matches($"<option value=\"{list.Id}\" selected>", page);
        var other = await PageAsync(client, $"/Outputs/Create?designId={design}&listId={foreign.Id}");
        Assert.Matches($"<option value=\"{design}\" selected>", other);
        Assert.DoesNotContain(foreign.Name, other);
        Assert.DoesNotContain($"<option value=\"{foreign.Id}\"", Regex.Match(other, "<select[^>]*id=\"Input_DataListId\".*?</select>", RegexOptions.Singleline).Value);
    }

    [Fact]
    public async Task The_columns_of_a_list_are_taken_from_the_own_designs_first_and_a_new_list_cannot_be_deleted()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        var name = Unique("Meins ");
        var design = await DesignAsync(Role.Designer, name);
        var list = await As(Role.Designer, biz => DataListLogic.SaveGeneralAsync(biz, null, new DataListLogic.ListInput(Unique("Liste "), null, false)));
        using var client = await SignInAsync(await UserAsync(Role.Designer));

        var select = Regex.Match(await PageAsync(client, $"/DataLists/Edit/{list.Id}?tab=columns"), "<select[^>]*name=\"DesignId\".*?</select>", RegexOptions.Singleline).Value;
        Assert.Equal([DesignChoices.Mine, DesignChoices.Templates], Regex.Matches(select, "<optgroup label=\"([^\"]+)\"").Select(m => m.Groups[1].Value));
        Assert.True(select.IndexOf(name, StringComparison.Ordinal) < select.IndexOf(DesignChoices.Templates, StringComparison.Ordinal));

        var fresh = await PageAsync(client, "/DataLists/Edit");
        Assert.DoesNotContain("handler=Delete", fresh);
        Assert.DoesNotContain("Löschen</span>", fresh);
    }
}
