import type { PrismaClient } from '@prisma/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * May a guest see what was made in this session? With a live share of it, or of a machine
 * of its owner's. Which of an owner's machines a session is on is not known here; the
 * bridge that serves the guest its transcript is the one that decides that. A grant on a
 * machine that has left the account is no grant, as in `authorizeDevice`.
 */
export async function guestSeesSession(prisma: PrismaClient, ownerId: string, sessionId: string, userId: string): Promise<boolean> {
  const [members, shares] = await Promise.all([
    prisma.deviceMember.findMany({ where: { userId, ownerId, revokedAt: null }, select: { deviceId: true } }),
    UUID.test(sessionId) ? prisma.sessionShare.findMany({ where: { userId, ownerId, sessionId, revokedAt: null }, select: { deviceId: true } }) : [],
  ]);
  const devices = [...members, ...shares].map((g) => g.deviceId);
  if (!devices.length) return false;
  return (await prisma.device.count({ where: { id: { in: devices }, userId: ownerId, revokedAt: null } })) > 0;
}
