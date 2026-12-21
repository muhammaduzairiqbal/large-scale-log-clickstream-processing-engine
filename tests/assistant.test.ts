import { describe,it,expect } from "vitest";
import { parseAssistantCommand } from "../shared/assistant";
describe("assistant parser",()=>{
  it("stream controls",()=>{
    expect(parseAssistantCommand("Start the stream")).toEqual({type:"start-stream"});
    expect(parseAssistantCommand("Stop the stream")).toEqual({type:"stop-stream"});
    expect(parseAssistantCommand("Set rate to 200")).toEqual({type:"set-rate",rate:200});
    expect(parseAssistantCommand("set rate to 99999")).toEqual({type:"set-rate",rate:1000});
  });
  it("questions",()=>{
    expect(parseAssistantCommand("What is the funnel conversion?").type).toBe("funnel");
    expect(parseAssistantCommand("Top pages").type).toBe("top-pages");
    expect(parseAssistantCommand("What is the error rate?").type).toBe("error-rate");
    expect(parseAssistantCommand("Slowest query").type).toBe("slowest-query");
    expect(parseAssistantCommand("Show alerts").type).toBe("alerts");
    expect(parseAssistantCommand("Throughput?").type).toBe("throughput");
    expect(parseAssistantCommand("How many sessions?").type).toBe("sessions");
    expect(parseAssistantCommand("Storage size").type).toBe("storage");
  });
  it("actions needing confirmation + navigation",()=>{
    expect(parseAssistantCommand("Replay last 24 hours")).toEqual({type:"replay",hours:24});
    expect(parseAssistantCommand("Send a burst of 5000")).toEqual({type:"burst",count:5000});
    expect(parseAssistantCommand("Inject an error spike").type).toBe("inject-spike");
    expect(parseAssistantCommand("Open performance")).toEqual({type:"navigate",screen:"performance"});
    expect(parseAssistantCommand("yes")).toEqual({type:"confirm-yes"});
    expect(parseAssistantCommand("no")).toEqual({type:"confirm-no"});
  });
  it("off-topic refusal",()=>{
    expect(parseAssistantCommand("Tell me a joke").type).toBe("off-topic");
    expect(parseAssistantCommand("What is the weather?").type).toBe("off-topic");
    expect(parseAssistantCommand("help").type).toBe("help");
  });
});
