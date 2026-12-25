using MatCan.Data.Entities;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Logic;

/// <summary>The activity log and the facts of the system page.</summary>
public static class SystemLogic
{
    public static IQueryable<ActivityLog> Activity(Biz biz)
    {
        biz.RequireAdmin();
        return biz.Db.ActivityLog.AsNoTracking();
    }

    /// <summary>The numbers of the whole installation, over every area (numbers only: an administrator does not see into the areas of others). A design nobody has done anything with is none yet.</summary>
    public sealed record Facts(int Users, int AiRuns, int Designs, int Templates, int Assets, int Fonts, int DataLists, int Outputs, string Database);

    public static async Task<Facts> FactsAsync(Biz biz)
    {
        biz.RequireAdmin();
        var db = biz.Db;
        var version = "";
        try
        {
            await db.Database.OpenConnectionAsync();
            await using var command = db.Database.GetDbConnection().CreateCommand();
            command.CommandText = "SHOW server_version";
            version = "PostgreSQL " + await command.ExecuteScalarAsync();
        }
        finally
        {
            await db.Database.CloseConnectionAsync();
        }

        return new Facts(
            await db.User.CountAsync(),
            await db.AiRun.CountAsync(),
            await db.Design.CountAsync(d => !d.IsTemplate && !d.IsBlank),
            await db.Design.CountAsync(d => d.IsTemplate),
            await db.Asset.CountAsync(),
            await db.Font.CountAsync(),
            await db.DataList.CountAsync(),
            await db.OutputJob.CountAsync(),
            version);
    }
}
