package com.cognecto.pmis.converter;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.fail;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.networknt.schema.Error;
import com.networknt.schema.InputFormat;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The ScheduleDocument contract owned by {@code packages/shared} (plan S1): its JSON Schema, plus the reference checks
 * the zod schema adds (unique ids per kind, every reference inside the same project), which JSON Schema cannot say.
 */
final class Contract
{
   private Contract()
   {
   }

   static final ObjectMapper JSON = new ObjectMapper();

   /** Fails the test with every problem when the document breaks the contract; returns it parsed. */
   static JsonNode assertValid(byte[] document)
   {
      String text = new String(document, java.nio.charset.StandardCharsets.UTF_8);
      List<Error> errors = schema().validate(text, InputFormat.JSON);
      if (!errors.isEmpty())
      {
         fail("The document breaks the ScheduleDocument JSON Schema:\n" + String.join("\n", errors.stream().limit(30).map(Object::toString).toList()));
      }
      JsonNode root;
      try
      {
         root = JSON.readTree(document);
      }
      catch (IOException ex)
      {
         throw new AssertionError(ex);
      }
      List<String> problems = new ArrayList<>();
      for (JsonNode project : root.get("projects"))
      {
         checkReferences(project, problems);
      }
      assertEquals(List.of(), problems, "reference checks of the zod schema");
      return root;
   }

   private static void checkReferences(JsonNode project, List<String> problems)
   {
      String where = "project " + project.get("id").asText() + ": ";
      Set<String> calendars = ids(project.get("calendars"), where + "calendar", problems);
      Set<String> wbs = ids(project.get("wbs"), where + "WBS node", problems);
      Set<String> activities = ids(project.get("activities"), where + "activity", problems);
      Set<String> resources = ids(project.get("resources"), where + "resource", problems);
      Set<String> udfs = new HashSet<>();
      project.get("udfDefinitions").forEach(u -> udfs.add(u.get("id").asText()));
      Map<String, Set<String>> codeValues = new HashMap<>();
      for (JsonNode type : project.get("activityCodes"))
      {
         Set<String> values = new HashSet<>();
         type.get("values").forEach(v -> values.add(v.get("id").asText()));
         codeValues.put(type.get("id").asText(), values);
      }

      refer(calendars, project.get("defaultCalendarId"), where + "default calendar", problems);
      project.get("calendars").forEach(c -> refer(calendars, c.get("parentId"), where + "calendar parent", problems));
      project.get("wbs").forEach(n -> refer(wbs, n.get("parentId"), where + "WBS parent", problems));
      for (JsonNode a : project.get("activities"))
      {
         refer(wbs, a.get("wbsId"), where + "activity WBS", problems);
         refer(activities, a.get("parentId"), where + "activity parent", problems);
         refer(calendars, a.get("calendarId"), where + "activity calendar", problems);
         if (a.has("codes"))
         {
            a.get("codes").forEach(c -> refer(codeValues.getOrDefault(c.get("typeId").asText(), Set.of()), c.get("valueId"), where + "code value", problems));
         }
         if (a.has("udfs"))
         {
            a.get("udfs").forEach(u -> refer(udfs, u.get("udfId"), where + "activity UDF", problems));
         }
      }
      for (JsonNode r : project.get("relationships"))
      {
         refer(activities, r.get("predecessorId"), where + "predecessor", problems);
         refer(activities, r.get("successorId"), where + "successor", problems);
      }
      for (JsonNode r : project.get("resources"))
      {
         refer(calendars, r.get("calendarId"), where + "resource calendar", problems);
         if (r.has("udfs"))
         {
            r.get("udfs").forEach(u -> refer(udfs, u.get("udfId"), where + "resource UDF", problems));
         }
      }
      for (JsonNode a : project.get("assignments"))
      {
         refer(activities, a.get("activityId"), where + "assignment activity", problems);
         refer(resources, a.get("resourceId"), where + "assignment resource", problems);
      }
      for (JsonNode b : project.get("baselines"))
      {
         b.get("activities").forEach(a -> refer(activities, a.get("activityId"), where + "baseline activity", problems));
      }
   }

   private static Set<String> ids(JsonNode list, String what, List<String> problems)
   {
      Set<String> seen = new HashSet<>();
      for (JsonNode item : list)
      {
         String id = item.get("id").asText();
         if (!seen.add(id))
         {
            problems.add("Another " + what + " already has the id " + id);
         }
      }
      return seen;
   }

   private static void refer(Set<String> known, JsonNode value, String what, List<String> problems)
   {
      if (value != null && !known.contains(value.asText()))
      {
         problems.add("No " + what + " with the id " + value.asText());
      }
   }

   private static Schema schema()
   {
      if (s_schema == null)
      {
         try (InputStream in = Files.newInputStream(schemaPath()))
         {
            s_schema = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_2020_12).getSchema(in, InputFormat.JSON);
         }
         catch (IOException ex)
         {
            throw new AssertionError(ex);
         }
      }
      return s_schema;
   }

   /** {@code packages/shared/schedule-document.schema.json}, found from the system property or the repository root. */
   static Path schemaPath()
   {
      String property = System.getProperty("schedule.schema");
      if (property != null)
      {
         return Paths.get(property);
      }
      for (Path dir = Paths.get("").toAbsolutePath(); dir != null; dir = dir.getParent())
      {
         Path candidate = dir.resolve("packages/shared/schedule-document.schema.json");
         if (Files.isRegularFile(candidate))
         {
            return candidate;
         }
      }
      throw new AssertionError("packages/shared/schedule-document.schema.json not found above " + Paths.get("").toAbsolutePath());
   }

   private static Schema s_schema;
}
