using System.Globalization;
using MatCan.Data;
using MatCan.Data.Entities;
using MatPlatform;
using Microsoft.EntityFrameworkCore;

namespace MatCan.Services.Auth;

/// <summary>The programs people have connected (<see cref="UserDevice"/>), for the sign-in of devices from MatPlatform. A key acts as its person, with the role they have at that request.</summary>
public sealed class DeviceStore(DtDbContext db, SessionCache sessions, ICurrentUser user, ActivityLogger log) : IMatDeviceStore
{
    public async Task<MatDeviceAccount?> AccountAsync(string userId, CancellationToken ct)
    {
        // the same people who may sign in with a password: not switched off, approved
        if (!TryId(userId, out var id) || await db.User.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id && u.IsActive && u.ApprovalState == ApprovalState.Approved, ct) is not { } person)
        {
            return null;
        }

        var snapshot = new SessionSnapshot(person.Id, person.DisplayName, person.Email, person.Role, person.Theme, HasTotp: false);
        return new MatDeviceAccount(userId, person.DisplayName, person.Email, SignInService.BuildPrincipal(snapshot, Guid.Empty));
    }

    public async Task AddAsync(MatDevice device, string keyHash, CancellationToken ct)
    {
        var userId = long.Parse(device.UserId, CultureInfo.InvariantCulture);
        var row = new UserDevice
        {
            UserId = userId, CreateUserId = userId, KeyHash = keyHash, Client = device.Client, DeviceName = device.DeviceName, LastUsedDate = device.LastUsed?.UtcDateTime, LastIpAddress = device.LastAddress,
        };
        db.UserDevice.Add(row);
        await db.SaveChangesAsync(ct);

        // the program that polls is nobody yet: the entry of the log belongs to the person who allowed it
        var name = await db.User.Where(u => u.Id == userId).Select(u => u.DisplayName).FirstOrDefaultAsync(ct);
        using var acting = user.RunAs(userId, name, UserRole.Member);
        await log.LogAsync("Gerät verbunden", nameof(UserDevice), row.Id, device.DeviceName);
    }

    public async Task<MatDevice?> FindAsync(string keyHash, CancellationToken ct)
        => await db.UserDevice.AsNoTracking().FirstOrDefaultAsync(d => d.KeyHash == keyHash, ct) is { } device ? Shape(device) : null;

    public async Task<IReadOnlyList<MatDevice>> ListAsync(string userId, CancellationToken ct)
        => TryId(userId, out var id) ? [.. (await db.UserDevice.AsNoTracking().Where(d => d.UserId == id).OrderByDescending(d => d.CreateDate).ToListAsync(ct)).Select(Shape)] : [];

    public async Task<bool> RemoveAsync(string userId, string id, CancellationToken ct)
    {
        if (!TryId(userId, out var owner) || !TryId(id, out var deviceId)
            || await db.UserDevice.AsNoTracking().FirstOrDefaultAsync(d => d.Id == deviceId && d.UserId == owner, ct) is not { } device
            // two clicks on "Trennen" are one: the second finds nothing any more
            || await db.UserDevice.Where(d => d.Id == deviceId).ExecuteDeleteAsync(ct) == 0)
        {
            return false;
        }

        // its session went with it (the foreign key); nothing of it stays in the cache
        sessions.InvalidateUser(owner);
        await log.LogAsync("Gerät getrennt", nameof(UserDevice), deviceId, device.DeviceName);
        return true;
    }

    public async Task TouchAsync(string id, DateTimeOffset now, string? address, CancellationToken ct)
    {
        if (TryId(id, out var deviceId))
        {
            DateTime? used = now.UtcDateTime;
            await db.UserDevice.Where(d => d.Id == deviceId).ExecuteUpdateAsync(set => set.SetProperty(d => d.LastUsedDate, used).SetProperty(d => d.LastIpAddress, address), ct);
        }
    }

    private static MatDevice Shape(UserDevice d) => new(
        d.Id.ToString(CultureInfo.InvariantCulture), d.UserId.ToString(CultureInfo.InvariantCulture), d.Client, d.DeviceName,
        new DateTimeOffset(d.CreateDate, TimeSpan.Zero), d.LastUsedDate is { } used ? new DateTimeOffset(used, TimeSpan.Zero) : null, d.LastIpAddress);

    private static bool TryId(string text, out long id) => long.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out id);
}
