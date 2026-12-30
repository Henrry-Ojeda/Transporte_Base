using System;
using System.Security.Cryptography;
using System.Text;

namespace TrazaLac.Core.Security
{
    /// <summary>
    /// Implementación RFC 6238 TOTP (Google Authenticator / Authy) sin dependencias externas,
    /// con comparación en tiempo constante y ventana de tolerancia ±1 paso (30 s).
    /// </summary>
    public static class TotpHelper
    {
        private const string Base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
        private const int StepSeconds = 30;
        private const int Digits = 6;

        public static string GenerateBase32Secret(int numBytes = 20)
        {
            var bytes = RandomNumberGenerator.GetBytes(numBytes);
            return Base32Encode(bytes);
        }

        public static string BuildOtpAuthUri(string issuer, string accountLabel, string base32Secret)
        {
            var safeIssuer = Uri.EscapeDataString(string.IsNullOrWhiteSpace(issuer) ? "TrazaLac" : issuer.Trim());
            var safeAccount = Uri.EscapeDataString(string.IsNullOrWhiteSpace(accountLabel) ? "usuario" : accountLabel.Trim());
            return $"otpauth://totp/{safeIssuer}:{safeAccount}?secret={base32Secret}&issuer={safeIssuer}&algorithm=SHA1&digits={Digits}&period={StepSeconds}";
        }

        public static string ComputeCode(string base32Secret, DateTimeOffset utcNow)
        {
            var key = Base32Decode(base32Secret);
            long counter = utcNow.ToUnixTimeSeconds() / StepSeconds;
            return ComputeHotp(key, counter);
        }

        public static bool VerifyCode(string? base32Secret, string? userCode, DateTimeOffset? utcNow = null, int allowedDriftSteps = 1)
        {
            if (string.IsNullOrWhiteSpace(base32Secret) || string.IsNullOrWhiteSpace(userCode))
                return false;

            var cleanCode = userCode.Trim().Replace(" ", "").Replace("-", "");
            if (cleanCode.Length != Digits)
                return false;

            foreach (char ch in cleanCode)
            {
                if (ch < '0' || ch > '9') return false;
            }

            byte[] key;
            try
            {
                key = Base32Decode(base32Secret);
            }
            catch
            {
                return false;
            }

            if (key.Length == 0) return false;

            long baseCounter = (utcNow ?? DateTimeOffset.UtcNow).ToUnixTimeSeconds() / StepSeconds;
            var userBytes = Encoding.ASCII.GetBytes(cleanCode);

            bool matched = false;
            for (int offset = -allowedDriftSteps; offset <= allowedDriftSteps; offset++)
            {
                var expected = ComputeHotp(key, baseCounter + offset);
                var expectedBytes = Encoding.ASCII.GetBytes(expected);
                if (CryptographicOperations.FixedTimeEquals(userBytes, expectedBytes))
                {
                    matched = true;
                }
            }
            return matched;
        }

        private static string ComputeHotp(byte[] key, long counter)
        {
            Span<byte> counterBytes = stackalloc byte[8];
            for (int i = 7; i >= 0; i--)
            {
                counterBytes[i] = (byte)(counter & 0xFF);
                counter >>= 8;
            }

            using var hmac = new HMACSHA1(key);
            var hash = hmac.ComputeHash(counterBytes.ToArray());
            int offset = hash[hash.Length - 1] & 0x0F;
            int binary =
                ((hash[offset] & 0x7F) << 24) |
                ((hash[offset + 1] & 0xFF) << 16) |
                ((hash[offset + 2] & 0xFF) << 8) |
                (hash[offset + 3] & 0xFF);

            int otp = binary % 1_000_000;
            return otp.ToString("D6");
        }

        public static string Base32Encode(byte[] data)
        {
            if (data == null || data.Length == 0) return string.Empty;
            var sb = new StringBuilder((data.Length * 8 + 4) / 5);
            int buffer = data[0];
            int next = 1;
            int bitsLeft = 8;

            while (bitsLeft > 0 || next < data.Length)
            {
                if (bitsLeft < 5)
                {
                    if (next < data.Length)
                    {
                        buffer <<= 8;
                        buffer |= data[next++] & 0xFF;
                        bitsLeft += 8;
                    }
                    else
                    {
                        int pad = 5 - bitsLeft;
                        buffer <<= pad;
                        bitsLeft += pad;
                    }
                }
                int index = 0x1F & (buffer >> (bitsLeft - 5));
                bitsLeft -= 5;
                sb.Append(Base32Alphabet[index]);
            }
            return sb.ToString();
        }

        public static byte[] Base32Decode(string base32)
        {
            var clean = (base32 ?? string.Empty).Trim().Replace("=", "").Replace(" ", "").Replace("-", "").ToUpperInvariant();
            if (clean.Length == 0) return Array.Empty<byte>();

            var output = new byte[clean.Length * 5 / 8];
            int buffer = 0;
            int bitsLeft = 0;
            int count = 0;

            foreach (char c in clean)
            {
                int val = Base32Alphabet.IndexOf(c);
                if (val < 0) throw new FormatException("Carácter Base32 inválido.");
                buffer <<= 5;
                buffer |= val & 0x1F;
                bitsLeft += 5;
                if (bitsLeft >= 8)
                {
                    output[count++] = (byte)(buffer >> (bitsLeft - 8));
                    bitsLeft -= 8;
                }
            }

            if (count == output.Length) return output;
            Array.Resize(ref output, count);
            return output;
        }
    }
}
