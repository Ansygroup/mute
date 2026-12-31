/* Mute's ear, as a sidecar process: tinyasr is loaded once, in its own process, and spoken to over
 * stdin/stdout in length-prefixed frames. One opcode per request, one JSON line per reply, so the
 * Node side needs no parsing of the library's own output: the event arrays pass through verbatim.
 *
 * Build (from the tinyasr checkout, then here):
 *   cargo build --release --features c-api
 *   cc -O2 -I tinyasr/include -o tinyasr-sidecar sidecar.c tinyasr/target/release/libtinyasr.a -lpthread -ldl -lm
 *
 * Ops: 'D' decode a whole utterance, 'S' start a live session, 'P' push a frame to it, 'F' finish it,
 * 'X' drop it, 'Q' quit. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "tinyasr.h"

static double now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}

static int read_exact(void *buf, size_t len) {
  size_t got = 0;
  while (got < len) {
    size_t n = fread((char *)buf + got, 1, len - got, stdin);
    if (n == 0) return 0;
    got += n;
  }
  return 1;
}

/* A frame: uint32 little-endian sample count, then that many float32 samples. The host is
 * little-endian on every platform Mute ships, and the frame never leaves the machine. */
static float *read_frame(uint32_t *count) {
  uint32_t n = 0;
  if (!read_exact(&n, sizeof n)) return NULL;
  if (n > 16000u * 600u) return NULL;
  float *pcm = malloc((size_t)n * sizeof(float) + 1);
  if (pcm == NULL) return NULL;
  if (n > 0 && !read_exact(pcm, (size_t)n * sizeof(float))) {
    free(pcm);
    return NULL;
  }
  *count = n;
  return pcm;
}

/* Every piece the file pass returns is a JSON array of {"text","start","end"}; the caller wants one
 * array, so the brackets come off and a comma goes between. */
static char *decode_all(tinyasr_models *m, const char *lang, const float *pcm, uint32_t n, uint32_t beam,
                        char *err, size_t err_len, double *ms, double *audio_ms) {
  tinyasr_file *f = tinyasr_file_new(m, lang, beam, err, err_len);
  if (f == NULL) return NULL;
  const double started = now_ms();
  tinyasr_file_push(f, pcm, n);
  tinyasr_file_finish(f);
  *audio_ms = ((double)n / 16000.0) * 1000.0;
  size_t cap = 256, len = 0;
  char *joined = malloc(cap);
  if (joined == NULL) {
    tinyasr_file_free(f);
    return NULL;
  }
  joined[0] = '\0';
  for (;;) {
    const char *piece = tinyasr_file_next(f);
    if (piece == NULL) break;
    const size_t plen = strlen(piece);
    if (plen < 2) continue;
    const size_t inner = plen - 2;
    if (len + inner + 2 > cap) {
      while (len + inner + 2 > cap) cap *= 2;
      char *grown = realloc(joined, cap);
      if (grown == NULL) break;
      joined = grown;
    }
    if (len > 0) joined[len++] = ',';
    memcpy(joined + len, piece + 1, inner);
    len += inner;
    joined[len] = '\0';
  }
  *ms = now_ms() - started;
  tinyasr_file_free(f);
  return joined;
}

int main(int argc, char **argv) {
  const char *asr = NULL, *vad = NULL, *lang = "ar";
  uint32_t threads = 1, beam = 4;
  for (int i = 1; i < argc; i++) {
    if (i + 1 >= argc) break;
    if (strcmp(argv[i], "--asr") == 0) asr = argv[++i];
    else if (strcmp(argv[i], "--vad") == 0) vad = argv[++i];
    else if (strcmp(argv[i], "--lang") == 0) lang = argv[++i];
    else if (strcmp(argv[i], "--threads") == 0) threads = (uint32_t)atoi(argv[++i]);
    else if (strcmp(argv[i], "--beam") == 0) beam = (uint32_t)atoi(argv[++i]);
  }
  if (asr == NULL || vad == NULL) {
    fprintf(stderr, "usage: tinyasr-sidecar --asr ar.tzf --vad silero_vad.onnx [--lang ar] [--threads 1] [--beam 4]\n");
    return 2;
  }

  char err[512] = {0};
  const double load_started = now_ms();
  tinyasr_models *m = tinyasr_load_file(asr, vad, err, sizeof err);
  const double load_ms = now_ms() - load_started;
  if (m == NULL) {
    fprintf(stderr, "load failed: %s\n", err);
    return 1;
  }
  if (threads > 1) tinyasr_set_threads(m, threads);

  printf("{\"ready\":true,\"loadMs\":%.1f,\"chunkMs\":%u,\"languages\":[", load_ms, tinyasr_chunk_ms(m));
  for (uint32_t i = 0; i < tinyasr_lang_count(m); i++) {
    const char *code = tinyasr_lang(m, i);
    printf("%s\"%s\"", i == 0 ? "" : ",", code == NULL ? "" : code);
  }
  printf("]}\n");
  fflush(stdout);

  tinyasr_session *session = NULL;
  for (;;) {
    int op = fgetc(stdin);
    if (op == EOF) break;
    if (op == 'Q') break;
    if (op == 'D') {
      uint32_t n = 0;
      float *pcm = read_frame(&n);
      if (pcm == NULL) break;
      double ms = 0, audio_ms = 0;
      char *pieces = decode_all(m, lang, pcm, n, beam, err, sizeof err, &ms, &audio_ms);
      if (pieces == NULL) printf("{\"op\":\"d\",\"error\":\"%s\"}\n", err);
      else printf("{\"op\":\"d\",\"ms\":%.1f,\"audioMs\":%.1f,\"pieces\":[%s]}\n", ms, audio_ms, pieces);
      free(pieces);
      free(pcm);
      fflush(stdout);
      continue;
    }
    if (op == 'S') {
      tinyasr_session_free(session);
      session = tinyasr_session_new(m, lang, NULL, beam, 0, err, sizeof err);
      if (session == NULL) printf("{\"op\":\"s\",\"error\":\"%s\"}\n", err);
      else printf("{\"op\":\"s\",\"ok\":true}\n");
      fflush(stdout);
      continue;
    }
    if (op == 'P' || op == 'F') {
      const char *events = NULL;
      if (op == 'F') {
        events = tinyasr_session_finish(session);
      } else {
        uint32_t n = 0;
        float *pcm = read_frame(&n);
        if (pcm == NULL) break;
        events = tinyasr_session_push(session, pcm, n);
        free(pcm);
      }
      printf("{\"op\":\"%c\",\"events\":%s}\n", op == 'F' ? 'f' : 'p', events == NULL ? "[]" : events);
      fflush(stdout);
      continue;
    }
    if (op == 'X') {
      tinyasr_session_free(session);
      session = NULL;
      printf("{\"op\":\"x\"}\n");
      fflush(stdout);
      continue;
    }
  }
  tinyasr_session_free(session);
  tinyasr_free(m);
  return 0;
}
