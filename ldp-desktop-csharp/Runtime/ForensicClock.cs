using System;
using System.Net;
using System.Net.Sockets;
using LDPDesktop.Models;

namespace LDPDesktop.Runtime
{
    public static class ForensicClock
    {
        public static ClockAttestation Attest(string server = "time.windows.com")
        {
            var local = DateTime.UtcNow;
            try
            {
                var packet = new byte[48];
                packet[0] = 0x1B;
                using var udp = new UdpClient();
                udp.Client.ReceiveTimeout = 2500;
                udp.Connect(server, 123);
                udp.Send(packet, packet.Length);
                var remote = new IPEndPoint(IPAddress.Any, 0);
                var reply = udp.Receive(ref remote);
                if (reply.Length < 48) throw new InvalidOperationException("NTP reply too short");
                uint seconds = ReadUInt32(reply, 40);
                uint fraction = ReadUInt32(reply, 44);
                var ntp = new DateTime(1900, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                    .AddSeconds(seconds)
                    .AddMilliseconds(fraction * 1000.0 / 4294967296.0);
                var offset = (int)(ntp - DateTime.UtcNow).TotalMilliseconds;
                return new ClockAttestation
                {
                    Status = "ATTESTED",
                    Source = server,
                    LocalTime = local.ToString("o"),
                    NtpTime = ntp.ToString("o"),
                    OffsetMs = offset,
                    Message = "NTP-attested clock"
                };
            }
            catch (Exception ex)
            {
                return new ClockAttestation
                {
                    Status = "UNATTESTED",
                    Source = server,
                    LocalTime = local.ToString("o"),
                    Message = "NTP unreachable: " + ex.Message
                };
            }
        }

        private static uint ReadUInt32(byte[] data, int offset) =>
            ((uint)data[offset] << 24) | ((uint)data[offset + 1] << 16) | ((uint)data[offset + 2] << 8) | data[offset + 3];
    }
}
