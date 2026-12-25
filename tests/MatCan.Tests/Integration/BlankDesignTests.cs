using System.Net;
using System.Text.Json;
using MatCan.Core.Documents;
using MatCan.Data;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MatCan.Tests.Integration;

/// <summary>
/// A click on a format makes a design that is only a sheet of paper (<see cref="Design.IsBlank"/>): no list shows it, its own address works, the first real change makes it a design like any other,
/// and without one the purge takes it after a day. Only the tiles ask for it: whoever creates a design without <c>blank</c> sees no change.
/// </summary>
[Collection("app")]
public sealed class BlankDesignTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    private static async Task<Design> Clicked(Biz biz, string preset = "business-card", long? space = null, long? folder = null)
        => await DesignLogic.CreateFromFormatAsync(biz, preset, null, null, null, null, space, folder, blank: true);

    private Task<bool> IsBlank(long id) => Db(db => db.Design.IgnoreQueryFilters().Where(d => d.Id == id).Select(d => d.IsBlank).FirstAsync());

    private Task<bool> Exists(long id) => Db(db => db.Design.AnyAsync(d => d.Id == id));

    /// <summary>As if it had been made (and looked at) that long ago.</summary>
    private Task Age(long id, TimeSpan age, TimeSpan? opened = null) => Db(async db =>
    {
        var made = DateTime.UtcNow - age;
        var seen = DateTime.UtcNow - (opened ?? age);
        await db.Design.Where(d => d.Id == id).ExecuteUpdateAsync(s => s.SetProperty(d => d.CreateDate, made));
        await db.ItemVisit.Where(v => v.ItemKind == ItemKind.Design && v.ItemId == id).ExecuteUpdateAsync(s => s.SetProperty(v => v.LastOpenedDate, seen));
    });

    private static string WithText(string json)
    {
        var doc = System.Text.Json.Nodes.JsonNode.Parse(json)!;
        doc["pages"]![0]!["elements"]!.AsArray().Add(System.Text.Json.Nodes.JsonNode.Parse("""{ "id": "t1", "type": "text", "x": 5, "y": 5, "w": 40, "h": 10, "text": "Hallo", "size": 12 }"""));
        return doc.ToJsonString();
    }

    [Fact]
    public async Task No_list_shows_a_blank_design_but_its_own_address_works()
    {
        if (!Enabled)
        {
            return;
        }

        await As(Role.Designer, async biz =>
        {
            var folder = await FolderLogic.CreateAsync(biz, null, null, "Mappe");
            var blank = await Clicked(biz, folder: folder.Id);
            var normal = await DesignLogic.CreateFromFormatAsync(biz, "business-card", null, null, null, null, null, folder.Id);
            Assert.True(blank.IsBlank);
            Assert.False(normal.IsBlank);

            // the pages of the design itself
            Assert.Equal("Unbenannt – Visitenkarte", (await DesignLogic.GetAsync(biz, blank.Id))!.Name);
            Assert.True((await DesignLogic.LoadAsync(biz, blank.Id))!.Blank);
            Assert.False((await DesignLogic.LoadAsync(biz, normal.Id))!.Blank);
            Assert.Equal(AccessLevel.Manage, await Access.LevelAsync(biz, ItemKind.Design, blank.Id));

            // every list: the browser in all its modes, the flat list, recent, search, selects, numbers, folder previews
            foreach (var query in new[] { new ItemQuery { FolderId = folder.Id }, new ItemQuery { SpaceId = blank.SpaceId, Recursive = true }, new ItemQuery { Scope = ItemScope.Recent }, new ItemQuery { Q = "Visitenkarte", Recursive = true } })
            {
                var ids = (await ItemLogic.QueryAsync(biz, query with { Take = ItemLogic.MaxPage })).Items.Where(i => i.Kind == ItemKind.Design).Select(i => i.Id).ToList();
                Assert.DoesNotContain(blank.Id, ids);
                Assert.Contains(normal.Id, ids);
            }

            Assert.False(await DesignLogic.Query(biz).AnyAsync(d => d.Id == blank.Id));
            Assert.DoesNotContain(await DesignLogic.RecentAsync(biz, 50), d => d.Id == blank.Id);
            Assert.DoesNotContain((await DesignLogic.SearchAsync(biz, "Unbenannt", 50)).Designs, d => d.Id == blank.Id);
            Assert.DoesNotContain(await DesignLogic.ChoicesAsync(biz), c => c.Id == blank.Id);
            Assert.Contains(await DesignLogic.ChoicesAsync(biz, also: blank.Id), c => c.Id == blank.Id);

            // a copy of the folder leaves it out
            var copy = Assert.Single(await ItemLogic.CopyAsync(biz, [new ItemRef(ItemKind.Folder, folder.Id)], null, null), i => i.Kind == ItemKind.Folder);
            Assert.Single((await ItemLogic.QueryAsync(biz, new ItemQuery { FolderId = copy.Id })).Items);

            // in the trash it is not shown either (there is nothing in it to bring back)
            await ItemLogic.TrashAsync(biz, [new ItemRef(ItemKind.Design, blank.Id)]);
            Assert.DoesNotContain((await ItemLogic.QueryAsync(biz, new ItemQuery { Scope = ItemScope.Trash, Take = ItemLogic.MaxPage })).Items, i => i.Id == blank.Id && i.Kind == ItemKind.Design);
        });
    }

    [Fact]
    public async Task Every_real_change_makes_it_a_design_like_any_other()
    {
        if (!Enabled)
        {
            return;
        }

        var viewer = await UserAsync(Role.Viewer);
        await As(Role.Designer, async biz =>
        {
            var folder = await FolderLogic.CreateAsync(biz, null, null, "Ziel");
            var changes = new (string What, Func<long, Task> Change)[]
            {
                ("saved with a change", async id => await DesignLogic.SaveDocumentAsync(biz, id, 1, WithText((await DesignLogic.LoadAsync(biz, id))!.DocumentJson), autosave: true)),
                ("renamed", id => DesignLogic.RenameAsync(biz, id, "Meine Karte")),
                ("renamed in the browser", id => ItemLogic.RenameAsync(biz, ItemKind.Design, id, "Meine Karte")),
                ("properties saved", id => DesignLogic.UpdatePropertiesAsync(biz, id, new DesignLogic.DesignInput("Karte", null, null, false))),
                ("shared with a person", id => ShareLogic.AddAsync(biz, ItemKind.Design, id, false, viewer, SharePermission.View)),
                ("given a link", id => ShareLogic.SetLinkAsync(biz, ItemKind.Design, id, LinkAudience.SignedIn, SharePermission.View, false, null)),
                ("moved", id => ItemLogic.MoveAsync(biz, [new ItemRef(ItemKind.Design, id)], null, folder.Id)),
                ("marked with a star", id => ItemLogic.StarAsync(biz, ItemKind.Design, id, true)),
                ("made a template", id => DesignLogic.SetTemplateAsync(biz, id, true)),
                ("commented", id => CommentLogic.AddAsync(biz, id, new CommentInput("Welche Farbe?", null, null, null, null, null, null))),
                ("used in a series", id => OutputLogic.SaveAsync(biz, null, new OutputLogic.OutputInput("Lauf", id, null, OutputRowSelection.All, [], 1, OutputMode.Single, null, false, OutputScale.Fit, 1, OutputFormat.Print, null, null))),
            };
            foreach (var (what, change) in changes)
            {
                var id = (await Clicked(biz)).Id;
                await change(id);
                Assert.False(await IsBlank(id), what);
                Assert.True(await DesignLogic.Query(biz).AnyAsync(d => d.Id == id), what);
            }
        });
    }

    [Fact]
    public async Task Looking_at_it_and_saving_nothing_new_is_no_change()
    {
        if (!Enabled)
        {
            return;
        }

        await As(Role.Designer, async biz =>
        {
            var design = await Clicked(biz);
            var loaded = (await DesignLogic.LoadAsync(biz, design.Id))!;
            Assert.False((await DesignLogic.SaveDocumentAsync(biz, design.Id, 1, loaded.DocumentJson)).Changed);
            await DesignLogic.RenameAsync(biz, design.Id, design.Name);
            await ItemLogic.VisitAsync(biz, ItemKind.Design, design.Id);
            await ItemLogic.StarAsync(biz, ItemKind.Design, design.Id, false);
            Assert.True(await IsBlank(design.Id));
            // no event for the log: "Design angelegt" is said of designs somebody works on
            Assert.False(await biz.Db.ActivityLog.AnyAsync(l => l.EntityType == nameof(Design) && l.EntityId == design.Id));

            // a copy of it and a copy of a template are asked for: never blank, whatever the caller says
            Assert.False((await DesignLogic.DuplicateAsync(biz, design.Id)).IsBlank);
            var template = await DesignLogic.Templates(biz).Select(d => d.Id).FirstAsync();
            Assert.False((await DesignLogic.CreateAsync(biz, new DesignLogic.NewDesign("Von Vorlage", null, null, null, null, null, template, Blank: true))).IsBlank);
            // one that was given a name is wanted
            Assert.False((await DesignLogic.CreateFromFormatAsync(biz, "business-card", null, null, null, "Meine Karte", blank: true)).IsBlank);
        });
    }

    [Fact]
    public async Task The_purge_takes_blank_designs_after_a_day_and_never_one_with_something_on_it()
    {
        if (!Enabled)
        {
            return;
        }

        var purger = Factory.Services.GetRequiredService<TrashPurger>();
        var day = TimeSpan.FromHours(25);
        var (old, young, open, filled, field, named, normal) = await As(Role.Designer, async biz =>
        {
            var ids = new List<long>();
            for (var i = 0; i < 6; i++)
            {
                ids.Add((await Clicked(biz)).Id);
            }

            await DesignLogic.RenameAsync(biz, ids[5], "Behalten");
            var plain = await DesignLogic.CreateFromFormatAsync(biz, "business-card", null, null, null, null);
            return (ids[0], ids[1], ids[2], ids[3], ids[4], ids[5], plain.Id);
        });
        foreach (var id in new[] { old, filled, field, named, normal })
        {
            await Age(id, day);
        }

        await Age(young, TimeSpan.FromHours(23));
        await Age(open, TimeSpan.FromDays(3), opened: TimeSpan.FromHours(2));
        // the mark is still set although the document holds something (an older version of the app saved it, a bug): the document decides
        await Db(async db =>
        {
            var document = await db.Design.Where(d => d.Id == filled).Select(d => d.DocumentJson).FirstAsync();
            var full = WithText(document);
            await db.Design.Where(d => d.Id == filled).ExecuteUpdateAsync(s => s.SetProperty(d => d.DocumentJson, full));
            var node = System.Text.Json.Nodes.JsonNode.Parse(document)!;
            node["fields"] = System.Text.Json.Nodes.JsonNode.Parse("""[{ "key": "Name", "label": "Name", "type": "text", "sample": "Gouda" }]""");
            var fields = node.ToJsonString();
            await db.Design.Where(d => d.Id == field).ExecuteUpdateAsync(s => s.SetProperty(d => d.DocumentJson, fields));
        });

        await purger.RunOnceAsync();

        Assert.False(await Exists(old));
        Assert.Equal(0, await Db(db => db.DesignRevision.CountAsync(r => r.DesignId == old)));
        Assert.Equal(0, await Db(db => db.ItemVisit.CountAsync(v => v.ItemKind == ItemKind.Design && v.ItemId == old)));
        Assert.True(await Exists(young));
        Assert.True(await IsBlank(young));
        // somebody opened it two hours ago: their tab still has its address
        Assert.True(await Exists(open));
        foreach (var id in new[] { filled, field, named, normal })
        {
            Assert.True(await Exists(id));
            Assert.False(await IsBlank(id));
        }
    }

    [Fact]
    public async Task An_editor_that_stood_open_longer_than_the_purge_waits_loses_nothing()
    {
        if (!Enabled)
        {
            return;
        }

        var id = await As(Role.Designer, async biz => (await Clicked(biz)).Id);
        var json = await As(Role.Designer, async biz => (await DesignLogic.LoadAsync(biz, id))!.DocumentJson);
        await Age(id, TimeSpan.FromDays(3));
        await Factory.Services.GetRequiredService<TrashPurger>().RunOnceAsync();
        Assert.False(await Exists(id));

        // nobody else brings it back
        await As(Role.Stranger, biz => Assert.ThrowsAsync<NotFoundException>(() => DesignLogic.SaveDocumentAsync(biz, id, 1, WithText(json))));
        await As(Role.Stranger, async biz => Assert.Null(await DesignLogic.LoadAsync(biz, id)));
        await As(Role.Stranger, async biz => Assert.Null(await DesignLogic.GetAsync(biz, id)));
        Assert.False(await Exists(id));

        // the laptop wakes up, the first change is saved: the design is back under its address
        await As(Role.Designer, async biz =>
        {
            Assert.True((await DesignLogic.SaveDocumentAsync(biz, id, 1, WithText(json), autosave: true)).Changed);
            Assert.True(await DesignLogic.Query(biz).AnyAsync(d => d.Id == id));
        });
        Assert.False(await IsBlank(id));

        // what a person deleted stays deleted
        await As(Role.Designer, async biz =>
        {
            var gone = await DesignLogic.CreateFromFormatAsync(biz, "business-card", null, null, null, null);
            await ItemLogic.TrashAsync(biz, [new ItemRef(ItemKind.Design, gone.Id)]);
            await ItemLogic.PurgeAsync(biz, [new ItemRef(ItemKind.Design, gone.Id)]);
            await Assert.ThrowsAsync<NotFoundException>(() => DesignLogic.SaveDocumentAsync(biz, gone.Id, 1, WithText(json)));
        });
    }

    /// <summary>
    /// The evening on a train: every save failed, the work is only in the browser, and the design was purged in the meantime. Its address works for the person who made it (the editor then offers the
    /// draft), and an open tab may begin with something else than a save.
    /// </summary>
    [Fact]
    public async Task The_address_of_a_purged_blank_design_works_again_for_the_person_who_made_it()
    {
        if (!Enabled)
        {
            return;
        }

        var purger = Factory.Services.GetRequiredService<TrashPurger>();
        async Task<long> Purged()
        {
            var id = await As(Role.Designer, async biz => (await Clicked(biz)).Id);
            await Age(id, TimeSpan.FromDays(3));
            await purger.RunOnceAsync();
            Assert.False(await Exists(id));
            return id;
        }

        var opened = await Purged();
        await As(Role.Designer, async biz => Assert.Equal(opened, (await DesignLogic.GetAsync(biz, opened))!.Id));
        var loaded = await Purged();
        await As(Role.Designer, async biz => Assert.Equal(1, (await DesignLogic.LoadAsync(biz, loaded))!.Revision));
        Assert.True(await IsBlank(loaded));
        var named = await Purged();
        await As(Role.Designer, async biz => Assert.Equal("Sommerfest", await DesignLogic.RenameAsync(biz, named, "Sommerfest")));
        Assert.False(await IsBlank(named));
    }

    /// <summary>The version before this one does not know the mark: what it saved or named must survive when the app is updated a second time.</summary>
    [Fact]
    public async Task The_purge_keeps_what_an_older_version_saved_or_named()
    {
        if (!Enabled)
        {
            return;
        }

        var (saved, named) = await As(Role.Designer, async biz => ((await Clicked(biz)).Id, (await Clicked(biz)).Id));
        await Age(saved, TimeSpan.FromDays(3));
        await Age(named, TimeSpan.FromDays(3));
        await Db(db => db.Design.Where(d => d.Id == saved).ExecuteUpdateAsync(s => s.SetProperty(d => d.Revision, 2)));
        await Db(db => db.Design.Where(d => d.Id == named).ExecuteUpdateAsync(s => s.SetProperty(d => d.Name, "Poster Sommerfest")));

        await Factory.Services.GetRequiredService<TrashPurger>().RunOnceAsync();

        Assert.True(await Exists(saved));
        Assert.True(await Exists(named));
        Assert.False(await IsBlank(saved));
        Assert.False(await IsBlank(named));
    }

    [Fact]
    public async Task The_public_view_of_a_folder_and_the_shared_list_do_not_show_it()
    {
        if (!Enabled)
        {
            return;
        }

        await using var _ = await PlatformAsync(new PlatformSettings { PublicLinks = true });
        var (folder, blank, normal, token) = await As(Role.Designer, async biz =>
        {
            var f = await FolderLogic.CreateAsync(biz, null, null, "Öffentlich");
            var b = await Clicked(biz, folder: f.Id);
            var n = await DesignLogic.CreateFromFormatAsync(biz, "business-card", null, null, null, "Sichtbar", null, f.Id);
            var link = await ShareLogic.SetLinkAsync(biz, ItemKind.Folder, f.Id, LinkAudience.Public, SharePermission.View, false, null);
            return (f.Id, b.Id, n.Id, link.Token);
        });
        var payload = await AsAnonymous(biz => PublicShareLogic.FolderAsync(biz, token, null));
        Assert.Equal(normal, Assert.Single(payload!.Items).Id);

        await ShareAsync(Role.Designer, ItemKind.Folder, folder, Role.Viewer);
        await As(Role.Viewer, async biz =>
        {
            var ids = (await ItemLogic.QueryAsync(biz, new ItemQuery { Scope = ItemScope.Shared, Recursive = true, Take = ItemLogic.MaxPage })).Items.Select(i => i.Id).ToList();
            Assert.DoesNotContain(blank, ids);
        });
    }

    [Fact]
    public async Task Handing_over_an_account_leaves_blank_designs_behind()
    {
        if (!Enabled)
        {
            return;
        }

        var leaver = await UserAsync("Geht");
        var heir = await UserAsync("Bleibt");
        var id = await AsUser(leaver, async biz => (await Clicked(biz)).Id);
        await As(Role.Admin, biz => UserLogic.DeleteAsync(biz, leaver, new UserLogic.TransferTarget(heir, null)));
        Assert.False(await Exists(id));
        // and no folder "Übernommen von ..." that looks empty
        await AsUser(heir, async biz => Assert.Empty((await ItemLogic.QueryAsync(biz, new ItemQuery { SpaceId = await biz.Db.User.Where(u => u.Id == heir).Select(u => u.PersonalSpaceId).FirstAsync(), Recursive = true })).Items));
    }

    [Fact]
    public async Task Only_the_tiles_ask_for_it_and_an_older_version_can_still_write_the_table()
    {
        if (!Enabled)
        {
            return;
        }

        await using var admins = await RealAdminsAsync();
        Factory.Services.GetRequiredService<SetupState>().Reset();
        using var client = await SignInAsync(await UserAsync(Role.Designer));

        async Task<long> Post(object body)
        {
            var response = await ApiPostAsync(client, "/api/designs", body);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            return json.RootElement.GetProperty("id").GetInt64();
        }

        var clicked = await Post(new { preset = "business-card", blank = true });
        var asked = await Post(new { preset = "business-card" });
        var custom = await Post(new { preset = "custom", width = 80, height = 40, unit = "mm", blank = true });
        Assert.True(await IsBlank(clicked));
        Assert.False(await IsBlank(asked));
        Assert.True(await IsBlank(custom));
        using (var loaded = JsonDocument.Parse(await client.GetStringAsync($"/api/designs/{clicked}")))
        {
            Assert.True(loaded.RootElement.GetProperty("blank").GetBoolean());
        }

        // the address works after a reload (the editor, the properties, the form of a series that starts from it)
        foreach (var page in new[] { $"/Designs/{clicked}/Designer", $"/Designs/Edit/{clicked}", $"/Outputs/Create?designId={clicked}" })
        {
            Assert.Equal(HttpStatusCode.OK, (await client.GetAsync(page)).StatusCode);
        }

        Assert.Contains($"value=\"{clicked}\"", await client.GetStringAsync($"/Outputs/Create?designId={clicked}"));
        Assert.DoesNotContain($"value=\"{clicked}\"", await client.GetStringAsync("/Outputs/Create"));

        // a version of the app that does not know the column inserts without it
        var fallback = await Db(db => db.Database.SqlQuery<string>($"SELECT column_default AS \"Value\" FROM information_schema.columns WHERE table_name = 'Design' AND column_name = 'IsBlank' AND is_nullable = 'NO'").SingleAsync());
        Assert.Equal("false", fallback);
    }
}
