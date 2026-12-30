import express from "express";
import cors from "cors";
import morgan from "morgan";
import { JSONPath } from "jsonpath-plus";
import { fetchSpark, loadSchema, SparkError } from "../../index.js";

const CACHE_CONTROL = "public, max-age=604800, immutable";

export async function serve(options: { port: number; schema?: string }) {
  const schema = await loadSchema(options.schema);

  const app = express();
  app.use(morgan("dev"));
  app.use(cors());
  app.disable("x-powered-by");
  app.enable("trust proxy");

  app.get("/:id", async (req, res) => {
    res.set("Cache-Control", "no-store");
    let headers: Record<string, string> = {};
    if (process.env.BYTEBIN_API_KEY) {
      headers = {
        "Bytebin-Api-Key": process.env.BYTEBIN_API_KEY,
        "Bytebin-Forwarded-For": req.ip ?? "",
      };
    }

    const full = ["", "1", "true"].includes(req.query.full as string);
    let data;
    try {
      data = await fetchSpark(req.params.id, {
        schema,
        headers,
        baseUrl: process.env.BYTEBIN_URL,
        metadataOnly: !full,
        normalize: req.query.normalize !== "0",
        normalizeMetadata: false,
      });
    } catch (err) {
      if (err instanceof SparkError) {
        res.status(400).send(err.message);
        return;
      }
      throw err;
    }

    try {
      let body: unknown = data;
      if (req.query.path) {
        body = JSONPath({
          path: req.query.path as string,
          json: data,
          wrap: false,
          preventEval: true,
        });
      }
      res.set("Cache-Control", CACHE_CONTROL);
      if (body === undefined) {
        res.status(204).end();
      } else {
        res.json(body);
      }
    } catch (e) {
      console.error(e);
      res.status(400).send("server error");
    }
  });

  const server = app.listen(options.port, () => {
    console.log("listening on port " + options.port);
  });

  function stop() {
    console.log("shutdown signal received, stopping server");
    server.close(() => {
      console.log("bye!");
    });
  }

  process.on("SIGTERM", () => stop());
  process.on("SIGINT", () => stop());
}
