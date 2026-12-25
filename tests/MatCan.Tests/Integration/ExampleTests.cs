using System.Diagnostics;
using System.Text.Json;
using MatCan.Core.Documents;
using MatCan.Data.Entities;
using MatCan.Logic;
using MatCan.Services;
using MatCan.Tests.Core;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MatCan.Tests.Integration;

/// <summary>What a new account starts with (Services/ExampleSeeder): the files, every way an account is made, once only, and that a failure costs the examples and not the account.</summary>
[Collection("app")]
public sealed class ExampleTests(AppTests.AppFactory factory) : PlatformTestBase(factory)
{
    private const string Strong = "ein-gutes-Passwort-1";

    private static readonly string[] Names = ["Einladung", "Poster", "Instagram-Beitrag", "Visitenkarte"];

    private static string Mailbox(string prefix) => $"{prefix}-{Guid.NewGuid():N}@test.local";

    /// <summary>The top of the person's own area as the page "Projekte" lists it.</summary>
    private Task<List<ItemRow>> TopAsync(long userId) => AsUser(userId, async biz => (await ItemLogic.QueryAsync(biz, new ItemQuery { SpaceId = await biz.PersonalSpaceIdAsync() })).Items.ToList());

    private Task<List<ItemRow>> InFolderAsync(long userId, long folder)
        => AsUser(userId, async biz => (await ItemLogic.QueryAsync(biz, new ItemQuery { SpaceId = await biz.PersonalSpaceIdAsync(), FolderId = folder })).Items.ToList());

    private Task<long> IdOfAsync(string email) => Db(db => db.User.Where(u => u.Email == email).Select(u => u.Id).SingleAsync());

    /// <summary>The one folder and the four designs, as the person sees them.</summary>
    private async Task<long> AssertExamplesAsync(long userId, params string[] more)
    {
        var folder = Assert.Single(await TopAsync(userId));
        Assert.Equal((ItemKind.Folder, "Beispiele", AccessLevel.Manage), (folder.Kind, folder.Name, folder.Level));
        // the tile of the folder has a picture of every design at once, without anybody having opened one
        Assert.Equal(4, folder.Previews.Count);
        var items = await InFolderAsync(userId, folder.Id);
        Assert.Equal([.. Names, .. more.Order()], items.Take(4).Select(i => i.Name).Concat(items.Skip(4).Select(i => i.Name).Order()));
        Assert.All(items, i => Assert.Equal((userId, AccessLevel.Manage, false), (i.CreateUserId, i.Level, i.IsTemplate)));
        return folder.Id;
    }

    [Fact]
    public void The_examples_are_valid_normalised_and_need_nothing_that_is_not_built_in()
    {
        Assert.Equal(Names, ExampleSeeder.All.Select(e => e.Name));
        var fonts = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoFiles.WwwRoot(), "fonts", "fonts.json"))).RootElement.EnumerateArray().Select(f => f.GetProperty("family").GetString()!).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var media = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoFiles.WwwRoot(), "builtin", "builtin.json"))).RootElement.EnumerateArray().Select(a => a.GetProperty("key").GetString()!).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var example in ExampleSeeder.All)
        {
            var again = DocumentValidator.Validate(example.DocumentJson);
            Assert.True(again.Ok, again.Error);
            Assert.Empty(again.Warnings);
            Assert.Equal(example.DocumentJson, again.Json);
            // plain texts: what a person sees on the page is what they edit
            Assert.Empty(example.Document.Fields);
            Assert.DoesNotContain("{{", example.DocumentJson);
            Assert.DoesNotContain("Kopie", example.Name);
            Assert.All(Placeholders.FontFamilies(example.Document), f => Assert.Contains(f, fonts));
            Assert.All(Placeholders.AssetKeys(example.Document), k => Assert.Contains(k, media));
            Assert.Equal([0x89, 0x50, 0x4E, 0x47], example.Picture.Take(4));
        }
    }

    [Fact]
    public async Task The_first_administrator_gets_the_designs_and_the_example_of_the_series_in_one_folder()
    {
        if (!Enabled)
        {
            return;
        }

        await Db(db => db.Setting.Where(s => s.Key == DemoSeeder.PersonalMarker).ExecuteDeleteAsync());
        var admin = await AsAnonymous(biz => UserLogic.CreateFirstAdminAsync(biz, Mailbox("erste"), "Erste Person", Strong));
        await using var real = new RealAdmins(Factory, [admin.Id]);
        await AssertExamplesAsync(admin.Id, "Käsetheke (Beispiel)", "Käsetheke – A4 mit 4 Etiketten");
    }

    [Fact]
    public async Task An_account_an_administrator_makes_starts_with_the_examples_and_an_edit_adds_nothing()
    {
        if (!Enabled)
        {
            return;
        }

        var email = Mailbox("neu");
        var user = await As(Role.Admin, biz => UserLogic.SaveAsync(biz, null, new UserLogic.UserInput("Neue Person", email, null, UserRole.Member, true, Strong)));
        var folder = await AssertExamplesAsync(user.Id);

        // normal designs of this person: revision 1 with its history entry, the media they use are noted, nothing was "used" yet
        var designs = await Db(db => db.Design.Include(d => d.Revisions).Where(d => d.FolderId == folder).ToListAsync());
        Assert.All(designs, d =>
        {
            Assert.Equal((1, false, (string?)null), (d.Revision, d.IsTemplate, d.TemplateKey));
            Assert.Equal(1, Assert.Single(d.Revisions).Revision);
            Assert.NotNull(d.ThumbnailHash);
        });
        Assert.True(await Db(db => db.ItemAssetRef.AnyAsync(r => r.ItemKind == ItemKind.Design && designs.Select(d => d.Id).Contains(r.ItemId))));
        Assert.Empty(await AsUser(user.Id, biz => ItemLogic.RecentAsync(biz, 20)));
        // a person can change one like any design of their own
        var card = designs.Single(d => d.Name == Names[0]);
        Assert.Equal(2, (await AsUser(user.Id, biz => DesignLogic.SaveDocumentAsync(biz, card.Id, 1, card.DocumentJson.Replace("Mia wird", "Emma wird")))).Revision);

        await As(Role.Admin, biz => UserLogic.SaveAsync(biz, user.Id, new UserLogic.UserInput("Neue Person B", email, null, UserRole.Member, true, null)));
        await AssertExamplesAsync(user.Id);
    }

    [Fact]
    public async Task A_folder_that_was_deleted_does_not_come_back_and_an_area_with_content_gets_nothing()
    {
        if (!Enabled)
        {
            return;
        }

        var user = await As(Role.Admin, biz => UserLogic.SaveAsync(biz, null, new UserLogic.UserInput("Neue Person", Mailbox("weg"), null, UserRole.Member, true, Strong)));
        var folder = Assert.Single(await TopAsync(user.Id));
        await AsUser(user.Id, biz => ItemLogic.TrashAsync(biz, [new ItemRef(ItemKind.Folder, folder.Id)]));
        await ExampleSeeder.WelcomeAsync(Factory.Services, user.Id);
        Assert.Empty(await TopAsync(user.Id));
        await AsUser(user.Id, biz => ItemLogic.PurgeAsync(biz, [new ItemRef(ItemKind.Folder, folder.Id)]));
        await ExampleSeeder.WelcomeAsync(Factory.Services, user.Id);
        Assert.Empty(await TopAsync(user.Id));

        // an account from before: something of its own is there
        var old = await UserAsync("alt");
        await AsUser(old, async biz => await FolderLogic.CreateAsync(biz, await biz.PersonalSpaceIdAsync(), null, "Mein Ordner", null));
        await ExampleSeeder.WelcomeAsync(Factory.Services, old);
        Assert.Equal("Mein Ordner", Assert.Single(await TopAsync(old)).Name);
    }

    [Fact]
    public async Task A_registration_starts_with_the_examples_with_an_invitation_at_once_and_without_one_a_moment_later()
    {
        if (!Enabled)
        {
            return;
        }

        await using (await PlatformAsync(new PlatformSettings { Registration = "open" }))
        {
            var team = await TeamAsync(Role.Designer);
            var invitation = (await As(Role.Designer, biz => InviteLogic.CreateAsync(biz, team, SpaceRole.Viewer, null, true, 7, 3))).Created.Single();
            var invited = Mailbox("eingeladen");
            ResetLimiter();
            await AsAnonymous(biz => RegistrationLogic.RegisterAsync(biz, new RegisterInput("Eingeladene Person", invited, Strong, Strong, invitation.Token)));
            await AssertExamplesAsync(await IdOfAsync(invited));

            var email = Mailbox("selbst");
            ResetLimiter();
            await AsAnonymous(biz => RegistrationLogic.RegisterAsync(biz, new RegisterInput("Neue Person", email, Strong, Strong, null)));
            var id = await IdOfAsync(email);
            // not waited for by the registration (the time of the answer must tell nothing), so the test waits
            var watch = Stopwatch.StartNew();
            while (watch.Elapsed < TimeSpan.FromSeconds(20) && (await TopAsync(id)).Count == 0)
            {
                await Task.Delay(50);
            }

            await AssertExamplesAsync(id);
        }
    }

    [Fact]
    public async Task When_the_examples_cannot_be_written_the_account_is_made_all_the_same()
    {
        if (!Enabled)
        {
            return;
        }

        // the last design is refused by the database: nothing of the folder may stay, and the account must work
        await Db(db => db.Database.ExecuteSqlRawAsync("""
            CREATE FUNCTION dt_test_refuse() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN IF NEW."Name" = ''Visitenkarte'' THEN RAISE EXCEPTION ''refused by the test''; END IF; RETURN NEW; END';
            CREATE TRIGGER dt_test_refuse BEFORE INSERT ON "Design" FOR EACH ROW EXECUTE FUNCTION dt_test_refuse();
            """));
        try
        {
            var user = await As(Role.Admin, biz => UserLogic.SaveAsync(biz, null, new UserLogic.UserInput("Neue Person", Mailbox("ohne"), null, UserRole.Member, true, Strong)));
            Assert.NotNull(user.PersonalSpaceId);
            Assert.Empty(await TopAsync(user.Id));
            // the request goes on with a database context that works
            await As(Role.Admin, biz => UserLogic.SaveAsync(biz, user.Id, new UserLogic.UserInput("Neue Person B", user.Email, null, UserRole.Member, true, null)));
            Assert.Equal("Neue Person B", await Db(db => db.User.Where(u => u.Id == user.Id).Select(u => u.DisplayName).SingleAsync()));
        }
        finally
        {
            await Db(db => db.Database.ExecuteSqlRawAsync("""DROP TRIGGER dt_test_refuse ON "Design"; DROP FUNCTION dt_test_refuse();"""));
        }
    }
}
