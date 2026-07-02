/* Milestone probe: utf8proc runs under wasmtime.
 *
 * Exercises case-folding (an ASCII and a non-ASCII codepoint) and NFC
 * normalization of a combining sequence, proving the library's data tables and
 * transform logic work on wasm32-wasi. Pure C, no Lua/libuv involved. */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "utf8proc.h"

int main(void) {
  /* Case folding: 'a' -> 'A', and 'é' (U+00E9) -> 'É' (U+00C9). */
  utf8proc_int32_t up_a = utf8proc_toupper((utf8proc_int32_t)'a');
  utf8proc_int32_t up_e = utf8proc_toupper(0x00E9);

  /* NFC: "e" + combining acute (U+0301) should compose to "é" (U+00E9). */
  const utf8proc_uint8_t input[] = {'e', 0xCC, 0x81, 0}; /* e + U+0301 */
  utf8proc_uint8_t* nfc = utf8proc_NFC(input);
  int composed_ok = nfc != NULL && (utf8proc_uint8_t)nfc[0] == 0xC3 &&
                    (utf8proc_uint8_t)nfc[1] == 0xA9 && nfc[2] == 0;

  printf("version=%s toupper_a=%d toupper_e=%d nfc_ok=%d\n",
         utf8proc_version(), (int)up_a, (int)up_e, composed_ok);

  free(nfc);
  return 0;
}
